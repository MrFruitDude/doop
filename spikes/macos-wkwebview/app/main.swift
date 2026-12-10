/* Zoop in a native AppKit window: the web app in a WKWebView, no Chromium.

   A spike for the question "would a native macOS app on WebKit be lighter than the CEF app?". It is driven by
   the bench (../bench/index.ts) over stdin and stdout, one JSON object per line:

     in:  {"id": 1, "cmd": "open", "url": "...", "cookies": [{"name", "value", "domain"}]}
     out: {"id": 1, "ok": true, ...}

   Commands: open, eval (the body of an async JS function, answered as its JSON), wheel, drag, key (real AppKit
   events through the window, at 60 Hz, as a trackpad or mouse sends them), snapshot, pids, quit. Run by hand it
   opens `--url` and stays open. */
import AppKit
import WebKit

func emit(_ obj: [String: Any]) {
  guard var data = try? JSONSerialization.data(withJSONObject: obj) else { return }
  data.append(10)
  FileHandle.standardOutput.write(data)
}

func epochMs() -> Double { Date().timeIntervalSince1970 * 1000 }

func arg(_ name: String) -> String? {
  let args = CommandLine.arguments
  guard let at = args.firstIndex(of: "--\(name)"), at + 1 < args.count else { return nil }
  return args[at + 1]
}

/** Sets a private WebKit property (`_set<Key>:`) when this WebKit has it; the spike runs without any of them.
 *  `key` has no underscore: KVC finds the underscored setter itself, and an unknown key would throw. */
@discardableResult
func setPrivate(_ object: NSObject, _ value: Any, _ key: String) -> Bool {
  let capitalized = key.prefix(1).uppercased() + key.dropFirst()
  guard object.responds(to: Selector("_set\(capitalized):")) || object.responds(to: Selector("set\(capitalized):"))
  else { return false }
  object.setValue(value, forKey: key)
  return true
}

final class Spike: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
  let size: NSSize
  let probe: String?
  var window: NSWindow!
  var web: WKWebView!
  var loadReply: Int?
  var eventNumber = 0
  var activity: NSObjectProtocol?

  init(size: NSSize, probe: String?) {
    self.size = size
    self.probe = probe
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    /* no App Nap or timer coalescing for the app while it is measured */
    activity = ProcessInfo.processInfo.beginActivity(
      options: [.userInitiated, .latencyCritical, .idleSystemSleepDisabled], reason: "Zoop WKWebView spike")

    let config = WKWebViewConfiguration()
    /* a fresh store per launch: no cache or storage carried from the run before */
    config.websiteDataStore = .nonPersistent()
    config.applicationNameForUserAgent = "Version/27.0 Safari/605.1.15"
    if let probe {
      config.userContentController.addUserScript(
        WKUserScript(source: probe, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
    web = WKWebView(frame: NSRect(origin: .zero, size: size), configuration: config)
    web.isInspectable = true
    web.navigationDelegate = self
    web.uiDelegate = self
    /* a window behind another must not stop drawing in the middle of a measurement (Chrome's
       --disable-backgrounding-occluded-windows) */
    let occlusionOff = setPrivate(web, false, "windowOcclusionDetectionEnabled")
    FileHandle.standardError.write("[spike] occlusion detection off: \(occlusionOff)\n".data(using: .utf8)!)

    window = NSWindow(
      contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled, .closable, .miniaturizable],
      backing: .buffered, defer: false)
    window.title = "Zoop (WKWebView spike)"
    window.contentView = web
    window.acceptsMouseMovedEvents = true
    window.isReleasedWhenClosed = false
    /* the main display, top left, where the bench's Chrome sits */
    if let screen = NSScreen.screens.first {
      window.setFrameTopLeftPoint(NSPoint(x: screen.visibleFrame.minX, y: screen.visibleFrame.maxY))
    }
    if arg("float") != "no" { window.level = .floating }
    window.makeKeyAndOrderFront(nil)
    window.makeFirstResponder(web)
    NSApp.activate(ignoringOtherApps: true)

    if let url = arg("url").flatMap(URL.init(string:)) { web.load(URLRequest(url: url)) }

    Thread.detachNewThread {
      while let line = readLine() { DispatchQueue.main.async { self.handle(line) } }
      DispatchQueue.main.async { NSApp.terminate(nil) }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
      FileHandle.standardError.write(
        "[spike] active: \(NSApp.isActive), key window: \(self.window.isKeyWindow)\n".data(using: .utf8)!)
    }
    emit(["event": "ready", "pid": Int(getpid())])
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

  // MARK: commands

  func reply(_ id: Int, _ fields: [String: Any] = [:]) {
    var out = fields
    out["id"] = id
    if out["ok"] == nil { out["ok"] = true }
    emit(out)
  }

  func fail(_ id: Int, _ message: String) { reply(id, ["ok": false, "error": message]) }

  func handle(_ line: String) {
    guard let data = line.data(using: .utf8),
      let msg = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
      let id = msg["id"] as? Int, let cmd = msg["cmd"] as? String
    else { return }
    let num = { (k: String) -> Double in (msg[k] as? NSNumber)?.doubleValue ?? 0 }
    let point = { (k: String) -> NSPoint in
      let p = msg[k] as? [String: Any] ?? [:]
      return NSPoint(x: (p["x"] as? NSNumber)?.doubleValue ?? 0, y: (p["y"] as? NSNumber)?.doubleValue ?? 0)
    }
    switch cmd {
    case "open": open(id, msg)
    case "eval": evaluate(id, msg["js"] as? String ?? "")
    case "wheel":
      wheel(
        id, at: point("at"), events: Int(num("events")), dx: num("dx"), dy: num("dy"),
        ctrl: (msg["ctrl"] as? Bool) ?? false)
    case "drag": drag(id, from: point("from"), to: point("to"), moves: Int(num("moves")))
    case "key": key(id, msg["key"] as? String ?? "")
    case "snapshot": snapshot(id, path: msg["path"] as? String ?? "")
    case "pids": reply(id, ["pids": pids()])
    case "quit":
      reply(id)
      DispatchQueue.main.async { NSApp.terminate(nil) }
    default: fail(id, "unknown command \(cmd)")
    }
  }

  func open(_ id: Int, _ msg: [String: Any]) {
    guard let url = (msg["url"] as? String).flatMap(URL.init(string:)) else { return fail(id, "no url") }
    let cookies = (msg["cookies"] as? [[String: Any]] ?? []).compactMap { c -> HTTPCookie? in
      HTTPCookie(properties: [
        .name: c["name"] as? String ?? "", .value: c["value"] as? String ?? "",
        .domain: c["domain"] as? String ?? url.host ?? "", .path: "/",
      ])
    }
    let store = web.configuration.websiteDataStore.httpCookieStore
    let group = DispatchGroup()
    for cookie in cookies {
      group.enter()
      store.setCookie(cookie) { group.leave() }
    }
    group.notify(queue: .main) {
      self.loadReply = id
      self.web.load(URLRequest(url: url))
    }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    if let id = loadReply {
      loadReply = nil
      reply(id, ["at": epochMs()])
    }
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    if let id = loadReply {
      loadReply = nil
      fail(id, error.localizedDescription)
    }
  }

  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error
  ) {
    self.webView(webView, didFail: navigation, withError: error)
  }

  /* the web content process went away: the bench should hear of it rather than time out */
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    emit(["event": "crashed"])
  }

  func evaluate(_ id: Int, _ js: String) {
    let body = "return JSON.stringify(await (async () => {\n\(js)\n})())"
    web.callAsyncJavaScript(body, arguments: [:], in: nil, in: .page) { result in
      switch result {
      case .success(let value): self.reply(id, ["value": (value as? String) ?? NSNull()])
      case .failure(let error): self.fail(id, "\(error)")
      }
    }
  }

  // MARK: input, as AppKit delivers it

  /** a point in the page (CSS px from the top left of the web view) in window coordinates */
  func inWindow(_ p: NSPoint) -> NSPoint { NSPoint(x: p.x, y: size.height - p.y) }

  func mouse(_ type: NSEvent.EventType, _ p: NSPoint, clicks: Int = 1) {
    eventNumber += 1
    guard
      let ev = NSEvent.mouseEvent(
        with: type, location: inWindow(p), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
        windowNumber: window.windowNumber, context: nil, eventNumber: eventNumber, clickCount: clicks,
        pressure: type == .leftMouseUp || type == .mouseMoved ? 0 : 1)
    else { return }
    /* straight to the web view, as the window would route it: an app the bench starts in the background may not
       become active, and an inactive window takes the first click to activate itself */
    switch type {
    case .leftMouseDown: web.mouseDown(with: ev)
    case .leftMouseDragged: web.mouseDragged(with: ev)
    case .leftMouseUp: web.mouseUp(with: ev)
    default: web.mouseMoved(with: ev)
    }
  }

  /** One wheel event in pixels, as a trackpad sends it: built as a CGEvent (AppKit has no public constructor for
   *  scroll events) and placed in this window. */
  func scroll(_ p: NSPoint, dx: Double, dy: Double, ctrl: Bool, phase: Int64) {
    guard
      let cg = CGEvent(
        scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: Int32((-dy).rounded()),
        wheel2: Int32((-dx).rounded()), wheel3: 0)
    else { return }
    cg.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
    /* a trackpad's gesture phase (began 1, changed 2, ended 4): WebKit reads a phaseless event as an old wheel */
    if useScrollPhases { cg.setIntegerValueField(.scrollWheelEventScrollPhase, value: phase) }
    cg.flags = ctrl ? .maskControl : []
    /* An NSEvent made from a CGEvent has no window, and reads the CGEvent's location (top-left origin, main
       display) as its locationInWindow (bottom-left origin): placed so that it is the point in this window, and
       handed to the web view as the window would hand it. */
    let top = NSScreen.screens.first?.frame.maxY ?? 0
    let w = inWindow(p)
    cg.location = CGPoint(x: w.x, y: top - w.y)
    guard let ev = NSEvent(cgEvent: cg) else { return }
    web.scrollWheel(with: ev)
  }

  /** `events` wheel events at 60 Hz; answers when the last was sent (epoch ms) */
  func wheel(_ id: Int, at: NSPoint, events: Int, dx: Double, dy: Double, ctrl: Bool) {
    let start = DispatchTime.now()
    var last = epochMs()
    for i in 0..<events {
      DispatchQueue.main.asyncAfter(deadline: start + Double(i) / 60) {
        last = epochMs()
        self.scroll(at, dx: dx, dy: dy, ctrl: ctrl, phase: i == 0 ? 1 : 2)
        if i == events - 1 {
          if useScrollPhases { self.scroll(at, dx: 0, dy: 0, ctrl: ctrl, phase: 4) }
          self.reply(id, ["at": last])
        }
      }
    }
    if events == 0 { reply(id, ["at": last]) }
  }

  func drag(_ id: Int, from: NSPoint, to: NSPoint, moves: Int) {
    mouse(.mouseMoved, from, clicks: 0)
    mouse(.leftMouseDown, from)
    let start = DispatchTime.now()
    for i in 1...max(1, moves) {
      DispatchQueue.main.asyncAfter(deadline: start + Double(i) / 60) {
        let t = Double(i) / Double(max(1, moves))
        let p = NSPoint(x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t)
        self.mouse(.leftMouseDragged, p)
        if i == max(1, moves) {
          let released = epochMs()
          self.mouse(.leftMouseUp, to)
          self.reply(id, ["at": released])
        }
      }
    }
  }

  func key(_ id: Int, _ name: String) {
    let keys: [String: (code: UInt16, chars: String, plain: String, flags: NSEvent.ModifierFlags)] = [
      "fit": (18, "!", "1", [.shift]),
      "nextPage": (121, String(UnicodeScalar(NSPageDownFunctionKey)!), String(UnicodeScalar(NSPageDownFunctionKey)!), []),
      "previousPage": (116, String(UnicodeScalar(NSPageUpFunctionKey)!), String(UnicodeScalar(NSPageUpFunctionKey)!), []),
    ]
    guard let k = keys[name] else { return fail(id, "unknown key \(name)") }
    window.makeFirstResponder(web)
    let pressed = epochMs()
    for type in [NSEvent.EventType.keyDown, .keyUp] {
      guard
        let ev = NSEvent.keyEvent(
          with: type, location: .zero, modifierFlags: k.flags, timestamp: ProcessInfo.processInfo.systemUptime,
          windowNumber: window.windowNumber, context: nil, characters: k.chars, charactersIgnoringModifiers: k.plain,
          isARepeat: false, keyCode: k.code)
      else { continue }
      if type == .keyDown { web.keyDown(with: ev) } else { web.keyUp(with: ev) }
    }
    reply(id, ["at": pressed])
  }

  func snapshot(_ id: Int, path: String) {
    let config = WKSnapshotConfiguration()
    config.afterScreenUpdates = true
    web.takeSnapshot(with: config) { image, error in
      guard let image, let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
        return self.fail(id, error.map { "\($0)" } ?? "no image")
      }
      let png = NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:])
      do {
        try png?.write(to: URL(fileURLWithPath: path))
        self.reply(id, ["width": cg.width, "height": cg.height])
      } catch {
        self.fail(id, "\(error)")
      }
    }
  }

  /** this process and the WebKit processes this web view runs on, where this WebKit says which */
  func pids() -> [Int] {
    var out = [Int(getpid())]
    for key in ["_webProcessIdentifier", "_gpuProcessIdentifier", "_networkProcessIdentifier"] {
      guard web.responds(to: Selector(key)), let n = web.value(forKey: key) as? NSNumber, n.intValue > 0 else {
        continue
      }
      out.append(n.intValue)
    }
    return out
  }
}

let useScrollPhases = arg("phases") != "no"
let width = Double(arg("width") ?? "1600") ?? 1600
let height = Double(arg("height") ?? "1000") ?? 1000
let probe = arg("probe").flatMap { try? String(contentsOfFile: $0, encoding: .utf8) }
setvbuf(stdout, nil, _IOLBF, 0)
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let spike = Spike(size: NSSize(width: width, height: height), probe: probe)
app.delegate = spike
app.run()

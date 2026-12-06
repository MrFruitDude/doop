//! Linux: a touchpad pinch zooms the canvas, not the whole app.
//!
//! WebKitGTK keeps a pinch for itself: its own zoom gesture scales the whole
//! page (rail, panels and all) and the page never hears of it, where Chromium
//! and Safari hand the page a Ctrl+wheel it can cancel. The canvas zooms on
//! that wheel (`Stage.tsx`), so the shell switches WebKit's gesture off and
//! reads the pinch itself, giving the page under the fingers the wheel a
//! browser would have sent. A page that does not listen stays as it is.

use std::cell::Cell;
use std::rc::Rc;

use gtk::glib;
use gtk::glib::translate::from_glib_none;
use gtk::prelude::*;
use webkit2gtk::WebViewExt;

/// The key WebKitGTK files its zoom gesture under on the web view's widget.
const WEBKIT_ZOOM_GESTURE: &std::ffi::CStr = c"wk-view-zoom-gesture";
/// Where the shell's own gesture is kept, so it lives as long as the view.
const SHELL_ZOOM_GESTURE: &str = "doop-pinch-gesture";

/// The wheel `deltaY` a browser sends for a pinch that changed the spread of
/// the fingers from `from` to `to`: the page zooms by `exp(-deltaY / 100)`.
fn wheel_delta(from: f64, to: f64) -> Option<f64> {
    if !(from > 0.0 && to > 0.0 && from.is_finite() && to.is_finite()) {
        return None;
    }
    let delta = -100.0 * (to / from).ln();
    (delta != 0.0).then_some(delta)
}

/// The script that hands the element at `(x, y)` a Ctrl+wheel of `delta_y`.
fn wheel_script(x: f64, y: f64, delta_y: f64) -> String {
    format!(
        "(()=>{{const t=document.elementFromPoint({x},{y})||document.documentElement;\
         t.dispatchEvent(new WheelEvent('wheel',{{deltaY:{delta_y},ctrlKey:true,clientX:{x},clientY:{y},\
         bubbles:true,cancelable:true}}))}})()"
    )
}

/// Takes the pinch from WebKit on this window's web view.
pub fn install(window: &tauri::WebviewWindow) {
    let installed = window.with_webview(|webview| takeover(&webview.inner()));
    if let Err(error) = installed {
        eprintln!("Pinch zoom: no web view to set up: {error}");
    }
}

fn takeover(view: &webkit2gtk::WebView) {
    // SAFETY: WebKitGTK stores a borrowed GtkGesture under this key (or
    // nothing, in a build that names it otherwise), and the view owns it.
    let webkit_gesture: Option<gtk::EventController> = unsafe {
        let object: *mut glib::gobject_ffi::GObject = view.as_ptr().cast();
        let gesture = glib::gobject_ffi::g_object_get_data(object, WEBKIT_ZOOM_GESTURE.as_ptr());
        (!gesture.is_null()).then(|| from_glib_none(gesture.cast::<gtk::ffi::GtkEventController>()))
    };
    let Some(webkit_gesture) = webkit_gesture else {
        // Without WebKit's gesture to switch off, ours would zoom twice over.
        eprintln!("Pinch zoom: WebKit's zoom gesture was not found; left as it is");
        return;
    };
    webkit_gesture.set_propagation_phase(gtk::PropagationPhase::None);

    let gesture = gtk::GestureZoom::new(view);
    gesture.set_propagation_phase(gtk::PropagationPhase::Capture);
    let last = Rc::new(Cell::new(1.0_f64));
    let begun = last.clone();
    gesture.connect_begin(move |_, _| begun.set(1.0));
    let page = view.clone();
    gesture.connect_scale_changed(move |gesture, scale| {
        // Fingers on a touchscreen reach the page as touches, and the canvas
        // reads those itself; only a touchpad's pinch needs the wheel.
        let touchpad = gesture
            .last_event(None)
            .is_some_and(|event| event.event_type() == gtk::gdk::EventType::TouchpadPinch);
        let Some(delta) = wheel_delta(last.replace(scale), scale).filter(|_| touchpad) else {
            return;
        };
        let Some((x, y)) = gesture.bounding_box_center() else {
            return;
        };
        #[allow(deprecated)] // evaluate_javascript needs WebKitGTK 2.40
        page.run_javascript(&wheel_script(x, y, delta), gtk::gio::Cancellable::NONE, |_| {});
    });
    // SAFETY: the key is the shell's own and is only ever given a GestureZoom.
    unsafe { view.set_data(SHELL_ZOOM_GESTURE, gesture) };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_wider_spread_is_a_wheel_towards_zooming_in() {
        let delta = wheel_delta(1.0, 2.0).unwrap();
        assert!(delta < 0.0);
        assert!(((-delta / 100.0).exp() - 2.0).abs() < 1e-9);
    }

    #[test]
    fn steps_of_one_pinch_add_up_to_its_whole_scale() {
        let total = wheel_delta(1.0, 1.2).unwrap() + wheel_delta(1.2, 0.5).unwrap();
        assert!(((-total / 100.0).exp() - 0.5).abs() < 1e-9);
    }

    #[test]
    fn no_change_or_a_scale_that_is_no_scale_sends_nothing() {
        assert_eq!(wheel_delta(1.5, 1.5), None);
        assert_eq!(wheel_delta(1.0, 0.0), None);
        assert_eq!(wheel_delta(0.0, 1.0), None);
        assert_eq!(wheel_delta(1.0, f64::NAN), None);
    }

    #[test]
    fn the_script_sends_a_cancelable_ctrl_wheel_at_the_point() {
        let script = wheel_script(120.5, 80.0, -12.25);
        assert!(script.contains("elementFromPoint(120.5,80)"));
        assert!(script.contains("deltaY:-12.25,ctrlKey:true,clientX:120.5,clientY:80"));
        assert!(script.contains("cancelable:true"));
    }

    const PAGE: &str = "<body style='margin:0;height:100vh'><script>\
        let wheels=0,ctrl=true,zoom=1;\
        addEventListener('wheel',e=>{e.preventDefault();wheels++;ctrl=ctrl&&e.ctrlKey;zoom*=Math.exp(-e.deltaY/100)},{passive:false});\
        setInterval(()=>{document.title=[visualViewport.scale.toFixed(2),wheels,ctrl,zoom.toFixed(2)].join(' ')},50)\
        </script></body>";

    fn spin(ms: u64) {
        let until = std::time::Instant::now() + std::time::Duration::from_millis(ms);
        while std::time::Instant::now() < until {
            while gtk::events_pending() {
                gtk::main_iteration();
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    }

    /// One step of a two-finger touchpad pinch over the view, as GDK reports it.
    fn pinch(view: &webkit2gtk::WebView, phase: gtk::gdk::ffi::GdkTouchpadGesturePhase, scale: f64) {
        use gtk::glib::translate::{ToGlibPtr, ToGlibPtrMut};
        let mut event = gtk::gdk::Event::new(gtk::gdk::EventType::TouchpadPinch);
        let pointer = gtk::gdk::Display::default().and_then(|d| d.default_seat()).and_then(|s| s.pointer());
        event.set_device(pointer.as_ref());
        // SAFETY: the event was made as a touchpad pinch, so that is its layout;
        // the window reference it is given is one it owns and drops with itself.
        unsafe {
            let whole: *mut gtk::gdk::ffi::GdkEvent = event.to_glib_none_mut().0;
            let raw: *mut gtk::gdk::ffi::GdkEventTouchpadPinch = whole.cast();
            (*raw).window = view.window().unwrap().to_glib_full();
            (*raw).send_event = 1;
            (*raw).phase = phase as i8;
            (*raw).n_fingers = 2;
            (*raw).x = 300.0;
            (*raw).y = 200.0;
            (*raw).scale = scale;
            gtk::gdk::ffi::gdk_event_set_source_device(raw.cast(), pointer.to_glib_none().0);
            gtk::ffi::gtk_main_do_event(raw.cast());
        }
    }

    /// What the page saw of a pinch out to twice the spread:
    /// (its own scale, wheels heard, all with Ctrl, the zoom those wheels ask for).
    fn pinched(taken_over: bool) -> (f64, u32, bool, f64) {
        let window = gtk::Window::new(gtk::WindowType::Toplevel);
        window.set_default_size(600, 400);
        let view = webkit2gtk::WebView::new();
        window.add(&view);
        view.load_html(PAGE, None);
        window.show_all();
        if taken_over {
            takeover(&view);
        }
        spin(1500);
        pinch(&view, gtk::gdk::ffi::GDK_TOUCHPAD_GESTURE_PHASE_BEGIN, 1.0);
        for step in 1..=10 {
            spin(30);
            pinch(&view, gtk::gdk::ffi::GDK_TOUCHPAD_GESTURE_PHASE_UPDATE, 1.0 + f64::from(step) * 0.1);
        }
        pinch(&view, gtk::gdk::ffi::GDK_TOUCHPAD_GESTURE_PHASE_END, 2.0);
        spin(800);
        let title = view.title().map(|t| t.to_string()).unwrap_or_default();
        window.close();
        let parts: Vec<&str> = title.split(' ').collect();
        (
            parts[0].parse().unwrap(),
            parts[1].parse().unwrap(),
            parts[2] == "true",
            parts[3].parse().unwrap(),
        )
    }

    #[test]
    #[ignore = "needs a display: xvfb-run cargo test pinch -- --ignored"]
    fn a_touchpad_pinch_reaches_the_page_as_ctrl_wheel_instead_of_scaling_it() {
        gtk::init().expect("a display");
        // WebKitGTK as it comes: the whole page is scaled and hears nothing.
        let (scale, wheels, _, _) = pinched(false);
        assert_eq!((scale, wheels), (2.0, 0));
        // With the shell's gesture: the page keeps its scale and gets the wheels.
        let (scale, wheels, ctrl, zoom) = pinched(true);
        assert_eq!(scale, 1.0);
        assert!(wheels > 0 && ctrl);
        assert!((zoom - 2.0).abs() < 0.02, "the wheels add up to {zoom}");
    }
}

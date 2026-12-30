# Changelog

## [0.27.2](https://github.com/MrFruitDude/doop/compare/desktop-v0.27.1...desktop-v0.27.2) (2026-12-30)


### Bug Fixes

* **desktop:** zoom the canvas with a touchpad pinch on Linux (doop-design/doop[#1254](https://github.com/MrFruitDude/doop/issues/1254)) ([5c02601](https://github.com/MrFruitDude/doop/commit/5c02601bc39116a6bf15136740e1fb30bed3c29b))
* **ios:** align Live Activity spacing with Apple guidelines (doop-design/doop[#1256](https://github.com/MrFruitDude/doop/issues/1256)) ([5c02601](https://github.com/MrFruitDude/doop/commit/5c02601bc39116a6bf15136740e1fb30bed3c29b))
* **server:** keep deleted frames deleted while a save is on its way (doop-design/doop[#1240](https://github.com/MrFruitDude/doop/issues/1240)) ([5c02601](https://github.com/MrFruitDude/doop/commit/5c02601bc39116a6bf15136740e1fb30bed3c29b))


### Performance

* **server:** duplicate a canvas from its stored frames (doop-design/doop[#1247](https://github.com/MrFruitDude/doop/issues/1247)) ([5c02601](https://github.com/MrFruitDude/doop/commit/5c02601bc39116a6bf15136740e1fb30bed3c29b))
* **server:** open a canvas without its frame html unless a route reads it (doop-design/doop[#1242](https://github.com/MrFruitDude/doop/issues/1242)) ([5c02601](https://github.com/MrFruitDude/doop/commit/5c02601bc39116a6bf15136740e1fb30bed3c29b))

## [0.27.1](https://github.com/MrFruitDude/doop/compare/desktop-v0.27.0...desktop-v0.27.1) (2026-12-25)


### Bug Fixes

* **server:** write out a canvas of large frames on a worker before sending it ([doop-design/doop#1056](https://github.com/doop-design/doop/pull/1056)) ([9c1971d](https://github.com/MrFruitDude/doop/commit/9c1971d026c5001d6f1e68fc7de930db7618c8f7))

## [0.27.0](https://github.com/MrFruitDude/doop/compare/desktop-v0.26.2...desktop-v0.27.0) (2026-12-24)


### Features

* **editor:** bring text, layer and page search into one find panel (doop-design/doop[#1050](https://github.com/MrFruitDude/doop/issues/1050)) ([570a176](https://github.com/MrFruitDude/doop/commit/570a176d62e1ec06e27246e6b89044cea3680d95))


### Bug Fixes

* **android:** show GitHub sign-in when enabled by the server (doop-design/doop[#1015](https://github.com/MrFruitDude/doop/issues/1015)) ([570a176](https://github.com/MrFruitDude/doop/commit/570a176d62e1ec06e27246e6b89044cea3680d95))
* **editor:** bring a deleted frame back whatever files it holds (doop-design/doop[#1047](https://github.com/MrFruitDude/doop/issues/1047)) ([570a176](https://github.com/MrFruitDude/doop/commit/570a176d62e1ec06e27246e6b89044cea3680d95))
* **editor:** give the bottom tool rail the side rail's measures (doop-design/doop[#1051](https://github.com/MrFruitDude/doop/issues/1051)) ([570a176](https://github.com/MrFruitDude/doop/commit/570a176d62e1ec06e27246e6b89044cea3680d95))
* **editor:** keep the tool rail off the top bar at 900px (doop-design/doop[#1049](https://github.com/MrFruitDude/doop/issues/1049)) ([570a176](https://github.com/MrFruitDude/doop/commit/570a176d62e1ec06e27246e6b89044cea3680d95))
* isolate canvas downloads from worker replacement (doop-design/doop[#1011](https://github.com/MrFruitDude/doop/issues/1011)) ([570a176](https://github.com/MrFruitDude/doop/commit/570a176d62e1ec06e27246e6b89044cea3680d95))
* preserve instance fills when named slots move (doop-design/doop[#1010](https://github.com/MrFruitDude/doop/issues/1010)) ([570a176](https://github.com/MrFruitDude/doop/commit/570a176d62e1ec06e27246e6b89044cea3680d95))
* preserve the contents of slots hosted on HTML templates (doop-design/doop[#1009](https://github.com/MrFruitDude/doop/issues/1009)) ([570a176](https://github.com/MrFruitDude/doop/commit/570a176d62e1ec06e27246e6b89044cea3680d95))
* require complete cold frame loads under concurrent edits (doop-design/doop[#1012](https://github.com/MrFruitDude/doop/issues/1012)) ([570a176](https://github.com/MrFruitDude/doop/commit/570a176d62e1ec06e27246e6b89044cea3680d95))
* **server:** read unclosed tags and strings in frame HTML once (doop-design/doop[#1046](https://github.com/MrFruitDude/doop/issues/1046)) ([570a176](https://github.com/MrFruitDude/doop/commit/570a176d62e1ec06e27246e6b89044cea3680d95))

## [0.26.2](https://github.com/MrFruitDude/doop/compare/desktop-v0.26.1...desktop-v0.26.2) (2026-12-22)


### Bug Fixes

* **deps:** bump Node to 26.15.1 for CVE-2026-143945 ([doop-design/doop#1000](https://github.com/doop-design/doop/pull/1000)) ([98f6dc4](https://github.com/MrFruitDude/doop/commit/98f6dc434bbfa929f110e80e4b1910dc2a95f2e9))
* **prototype:** keep links within copied frame groups ([doop-design/doop#982](https://github.com/doop-design/doop/pull/982)) ([98f6dc4](https://github.com/MrFruitDude/doop/commit/98f6dc434bbfa929f110e80e4b1910dc2a95f2e9))

## [0.26.1](https://github.com/MrFruitDude/doop/compare/desktop-v0.26.0...desktop-v0.26.1) (2026-12-20)


### Bug Fixes

* **desktop:** keep the appearance client-wide, never per server ([#162](https://github.com/MrFruitDude/doop/issues/162)) ([ac3eefb](https://github.com/MrFruitDude/doop/commit/ac3eefbbab465ab8207714430145d3577938999f))

## [0.26.0](https://github.com/MrFruitDude/doop/compare/desktop-v0.25.2...desktop-v0.26.0) (2026-12-18)


### Features

* **canvas:** add optional actors and shared component editing ([0a0ba73](https://github.com/MrFruitDude/doop/commit/0a0ba731178f94cd791ebab5781793b0e53d6b0e))


### Bug Fixes

* **actors:** revoke visitor access across server restarts ([6d897f7](https://github.com/MrFruitDude/doop/commit/6d897f78973c186f0ea9a51d04575d33a5502c30))
* **canvas:** keep peer cursors and name tags the same size while zooming ([6d897f7](https://github.com/MrFruitDude/doop/commit/6d897f78973c186f0ea9a51d04575d33a5502c30))
* **canvas:** paste copied layers onto the empty canvas ([6d897f7](https://github.com/MrFruitDude/doop/commit/6d897f78973c186f0ea9a51d04575d33a5502c30))
* **canvas:** paste standalone shapes into the selected frame ([6d897f7](https://github.com/MrFruitDude/doop/commit/6d897f78973c186f0ea9a51d04575d33a5502c30))
* **desktop:** keep working indicators visible during tab switches ([6d897f7](https://github.com/MrFruitDude/doop/commit/6d897f78973c186f0ea9a51d04575d33a5502c30))
* **fonts:** skip false family names on upload ([6d897f7](https://github.com/MrFruitDude/doop/commit/6d897f78973c186f0ea9a51d04575d33a5502c30))
* **frame-runtime:** let external scripts observe the initial render ([6d897f7](https://github.com/MrFruitDude/doop/commit/6d897f78973c186f0ea9a51d04575d33a5502c30))
* **frame-runtime:** prevent unstyled first paint while blocking head scripts load ([6d897f7](https://github.com/MrFruitDude/doop/commit/6d897f78973c186f0ea9a51d04575d33a5502c30))
* **importer:** keep escaped colons when pruning website styles ([6d897f7](https://github.com/MrFruitDude/doop/commit/6d897f78973c186f0ea9a51d04575d33a5502c30))
* **ios:** compile the page list in the app target ([6d897f7](https://github.com/MrFruitDude/doop/commit/6d897f78973c186f0ea9a51d04575d33a5502c30))
* **ios:** show GitHub sign-in when enabled by the server ([6d897f7](https://github.com/MrFruitDude/doop/commit/6d897f78973c186f0ea9a51d04575d33a5502c30))
* **test:** make the listen and Paper pixel tests pass on macOS ([6d897f7](https://github.com/MrFruitDude/doop/commit/6d897f78973c186f0ea9a51d04575d33a5502c30))


### Documentation

* **cli:** explain frame JPEGs and timed screenshot capture ([6d897f7](https://github.com/MrFruitDude/doop/commit/6d897f78973c186f0ea9a51d04575d33a5502c30))

## [0.25.2](https://github.com/MrFruitDude/doop/compare/desktop-v0.25.1...desktop-v0.25.2) (2026-12-14)


### Bug Fixes

* **desktop:** use Chromium for Linux pinch zoom and enable Windows touchpad zoom ([doop-design/doop#897](https://github.com/doop-design/doop/pull/897)) ([d7cc1a1](https://github.com/MrFruitDude/doop/commit/d7cc1a15aecf07a9f96b5b46483f598dd6f1e64d))
* **sync:** keep the fork's update feed and key in the Chromium Linux build ([8b1fce2](https://github.com/MrFruitDude/doop/commit/8b1fce2a5e441c18df6f70cfd905209ef2a8ab77))

## [0.25.1](https://github.com/MrFruitDude/doop/compare/desktop-v0.25.0...desktop-v0.25.1) (2026-12-14)


### Bug Fixes

* **desktop:** give the macOS app its own keychain item ([doop-design/doop#891](https://github.com/doop-design/doop/pull/891)) ([07e0843](https://github.com/MrFruitDude/doop/commit/07e084306a0171f06b7e36453f6b50817e0c511f))

## [0.25.0](https://github.com/MrFruitDude/doop/compare/desktop-v0.24.0...desktop-v0.25.0) (2026-12-13)


### Features

* **desktop:** permit the prototype player to enter native fullscreen ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **desktop:** show working agents in canvas tabs ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **editor:** add page search, fullscreen prototypes and desktop activity indicators ([doop-design/doop#883](https://github.com/doop-design/doop/pull/883)) ([46aad9a](https://github.com/MrFruitDude/doop/commit/46aad9adfc3f0201592cda1de20501d884bca64c))
* **frames:** workspace-defined frame statuses ([doop-design/doop#713](https://github.com/doop-design/doop/pull/713)) ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **pages:** find pages and frames by name across every page ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **prototype:** play a prototype full screen ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))


### Bug Fixes

* **db:** drain folder, workspace and webhook writes on shutdown ([doop-design/doop#849](https://github.com/doop-design/doop/pull/849)) ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **editor:** preserve selection during ungroup and wait for settled hit targets ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **ios:** extend the iPhone canvas behind floating controls ([doop-design/doop#878](https://github.com/doop-design/doop/pull/878)) ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **ios:** remove white seams around standalone canvas artwork ([doop-design/doop#877](https://github.com/doop-design/doop/pull/877)) ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **mobile:** render uploaded images after storage redirects ([doop-design/doop#876](https://github.com/doop-design/doop/pull/876)) ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **player:** handle fullscreen after frame focus and register the desktop route ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **previews:** prefer screen-sized frames and fit wide banners on dashboard cards ([doop-design/doop#884](https://github.com/doop-design/doop/pull/884)) ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **prototype:** make long pages scroll by default and preserve explicit Fit ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **prototype:** report failed comments inside the fullscreen player ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **prototype:** return a share link for each page and its flow start ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **server:** retain action type exports across the module split ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))


### Performance

* **canvas:** avoid parsing a selection when another frame changes ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **canvas:** parse a frame's HTML once per change for every layer view ([doop-design/doop#1004](https://github.com/doop-design/doop/pull/1004)) ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **canvas:** share one context menu across the Layers panel ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **room:** index connected sockets by canvas ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **server:** cache hashed assets as immutable ([doop-design/doop#871](https://github.com/doop-design/doop/pull/871)) ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))
* **web:** self-host the interface fonts ([doop-design/doop#870](https://github.com/doop-design/doop/pull/870)) ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))


### Documentation

* format updated server module references ([51632a8](https://github.com/MrFruitDude/doop/commit/51632a8bf1d5cce5dc3f153853ab913c0a686680))

## [0.24.0](https://github.com/MrFruitDude/doop/compare/desktop-v0.23.0...desktop-v0.24.0) (2026-12-11)


### Features

* **desktop:** one appearance for every team in the window ([#129](https://github.com/MrFruitDude/doop/issues/129)) ([b773837](https://github.com/MrFruitDude/doop/commit/b77383729d6d9d77bb5294437742308e1401732b))

## [0.23.0](https://github.com/MrFruitDude/doop/compare/desktop-v0.22.0...desktop-v0.23.0) (2026-12-11)


### Features

* **ios:** with a side rail, put the canvas actions in a capsule by the camera (doop-design/doop[#865](https://github.com/MrFruitDude/doop/issues/865)) ([9d08d92](https://github.com/MrFruitDude/doop/commit/9d08d92f375a7a5bede1558840c57a996e3e88e8))


### Bug Fixes

* **prototype:** keep open overlays attached to their triggers (doop-design/doop[#858](https://github.com/MrFruitDude/doop/issues/858)) ([9d08d92](https://github.com/MrFruitDude/doop/commit/9d08d92f375a7a5bede1558840c57a996e3e88e8))

## [0.22.0](https://github.com/MrFruitDude/doop/compare/desktop-v0.21.0...desktop-v0.22.0) (2026-12-11)


### Features

* **canvas:** text tool edits the text layer under it (doop-design/doop[#857](https://github.com/MrFruitDude/doop/issues/857)) ([1668c4d](https://github.com/MrFruitDude/doop/commit/1668c4d8f20611a390e66cf824fc2dfd55dda8eb))


### Bug Fixes

* **desktop:** stop typed keys firing macOS menu items, keep the shortcut hints (doop-design/doop[#859](https://github.com/MrFruitDude/doop/issues/859)) ([1668c4d](https://github.com/MrFruitDude/doop/commit/1668c4d8f20611a390e66cf824fc2dfd55dda8eb))

## [0.21.0](https://github.com/MrFruitDude/doop/compare/desktop-v0.20.0...desktop-v0.21.0) (2026-12-10)


### Features

* **teams:** one shared Personal across every account signed in in the window ([#105](https://github.com/MrFruitDude/doop/issues/105)) ([b553db1](https://github.com/MrFruitDude/doop/commit/b553db16381666a89baca6bad3fa30a79d82e569))
* **teams:** one team list across every server and account, no server picking ([#100](https://github.com/MrFruitDude/doop/issues/100)) ([a22c6e5](https://github.com/MrFruitDude/doop/commit/a22c6e5477e3e0eeef3397495361caa5f88d62b8))

## [0.20.0](https://github.com/MrFruitDude/doop/compare/desktop-v0.19.0...desktop-v0.20.0) (2026-12-10)


### Features

* **desktop:** several servers and accounts side by side, no restart to switch ([#91](https://github.com/MrFruitDude/doop/issues/91)) ([27a9194](https://github.com/MrFruitDude/doop/commit/27a9194b4de16f7bcf3ddf09af8b5dec5d129da7))

## [0.19.0](https://github.com/MrFruitDude/doop/compare/desktop-v0.18.0...desktop-v0.19.0) (2026-12-10)


### Features

* **brand:** zoop name and character everywhere, and a zoop colour scheme ([#77](https://github.com/MrFruitDude/doop/issues/77)) ([5ba656b](https://github.com/MrFruitDude/doop/commit/5ba656b391deeae758fd6c5cb0badf19ab92fa34))

## [0.18.0](https://github.com/MrFruitDude/doop/compare/desktop-v0.17.0...desktop-v0.18.0) (2026-12-09)


### Features

* **brand:** app icons show zoop on desktop, mobile and extensions ([#67](https://github.com/MrFruitDude/doop/issues/67)) ([2f0ed95](https://github.com/MrFruitDude/doop/commit/2f0ed955e11e0b471c91138df44c90fde2db4e7b))

## [0.17.0](https://github.com/MrFruitDude/doop/compare/desktop-v0.16.1...desktop-v0.17.0) (2026-12-08)


### Features

* **desktop:** update badge beside the Doop mark, restart without losing work ([#27](https://github.com/MrFruitDude/doop/issues/27)) ([93ad39d](https://github.com/MrFruitDude/doop/commit/93ad39d8e00aed4a61c67994be841d90d29abd0e))

## [0.16.1](https://github.com/MrFruitDude/doop/compare/desktop-v0.16.0...desktop-v0.16.1) (2026-12-08)


### Bug Fixes

* **desktop:** retry signing when Apple's timestamp server does not answer ([#23](https://github.com/MrFruitDude/doop/issues/23)) ([06ba405](https://github.com/MrFruitDude/doop/commit/06ba405193b035bb397f4132641115fff27a27fd))

## [0.16.0](https://github.com/MrFruitDude/doop/compare/desktop-v0.15.2...desktop-v0.16.0) (2026-12-08)


### Features

* **agent:** Mistral integration — Le Chat subscription, API key, server free tier, Vibe in Connect AI ([#761](https://github.com/MrFruitDude/doop/issues/761)) ([f2dfee0](https://github.com/MrFruitDude/doop/commit/f2dfee079634b19773ddf2d06b5e607d66d67c87))
* bring the live Lumo branch to main ([3478540](https://github.com/MrFruitDude/doop/commit/34785408f16b8621376ffb638afada8ec8dc712d))
* **desktop:** run canvas tasks on OpenCode over ACP ([#779](https://github.com/MrFruitDude/doop/issues/779)) ([18049d3](https://github.com/MrFruitDude/doop/commit/18049d3cfc66d8e932463210f6d2dc24b75039d8))
* **desktop:** sign in with Touch ID, and an own build that never asks for the keychain ([a8aebc2](https://github.com/MrFruitDude/doop/commit/a8aebc2854fd5e1f0bf46bb1a92f83b06faccbb2))
* **desktop:** sign in with Touch ID, and an own build that never asks for the keychain ([e808a85](https://github.com/MrFruitDude/doop/commit/e808a85fd9d9f47107751183e8b69f7ad606347e))
* switch between teams on different servers from the account menu ([c0889bc](https://github.com/MrFruitDude/doop/commit/c0889bc2b5eee8acf7c08f8e08761c081d95cbda))


### Bug Fixes

* **touch-id:** limit by address only where one was resolved ([f2ee245](https://github.com/MrFruitDude/doop/commit/f2ee245c0367781723e9e6eba830887642aa1f78))

## [0.15.2](https://github.com/doop-design/doop/compare/desktop-v0.15.1...desktop-v0.15.2) (2026-12-02)


### Bug Fixes

* **desktop:** run the Claude Plan on the API key or provider Claude Code is set up with ([#780](https://github.com/doop-design/doop/issues/780)) ([c42a3ac](https://github.com/doop-design/doop/commit/c42a3ace0b12fe95ed01940c2b15550246b8f269))


### Documentation

* **desktop:** point macOS builds at the Chromium shell ([#742](https://github.com/doop-design/doop/issues/742)) ([25869be](https://github.com/doop-design/doop/commit/25869be9779208db4dc789185b8172b2be394548))

## [0.15.1](https://github.com/doop-design/doop/compare/desktop-v0.15.0...desktop-v0.15.1) (2026-11-28)


### Bug Fixes

* **desktop:** open the browser from the Linux AppImage so Google sign-in works ([#766](https://github.com/doop-design/doop/issues/766)) ([e6e7dc6](https://github.com/doop-design/doop/commit/e6e7dc6158728c721d90930f43de8f302d7aa528))

## [0.15.0](https://github.com/doop-design/doop/compare/desktop-v0.14.0...desktop-v0.15.0) (2026-11-25)


### Features

* **desktop:** draw the Windows title bar in the page ([#521](https://github.com/doop-design/doop/issues/521)) ([1687192](https://github.com/doop-design/doop/commit/1687192ac4a1e05b55737dd27bce428db190a2e9))


### Bug Fixes

* **agent:** show why a Doop Agent run failed, and stop calling capped runs crashes ([#693](https://github.com/doop-design/doop/issues/693)) ([ac943b0](https://github.com/doop-design/doop/commit/ac943b05b7168f7e65c6d01d4d6fec01f29e10ad))
* **desktop:** find Claude Code installed with WinGet or npm on Windows ([#716](https://github.com/doop-design/doop/issues/716)) ([3c33e57](https://github.com/doop-design/doop/commit/3c33e572585bf05a5518abfecde211f05acb6989))

## [0.14.0](https://github.com/kgoedecke/doop/compare/desktop-v0.13.0...desktop-v0.14.0) (2026-11-16)


### Features

* **canvas:** action registry with ⌘K palette, main menu and editor shortcuts ([#448](https://github.com/kgoedecke/doop/issues/448)) ([1970798](https://github.com/kgoedecke/doop/commit/1970798b4f13c65c90654116d1dcf0ae634856c0))
* **desktop:** choose the Doop server from the sign-in screen ([#452](https://github.com/kgoedecke/doop/issues/452)) ([f98867a](https://github.com/kgoedecke/doop/commit/f98867a0917c36fcb2e1139b2f984a3ef9b4f0da))


### Bug Fixes

* **agent:** raise the resident step limit and finish runs whose work is done ([#517](https://github.com/kgoedecke/doop/issues/517)) ([e17dc2b](https://github.com/kgoedecke/doop/commit/e17dc2b940fb49e18a330cec96008112f2af5233))

## [0.13.0](https://github.com/kgoedecke/doop/compare/desktop-v0.12.0...desktop-v0.13.0) (2026-11-08)


### Features

* **desktop:** offer downloaded updates in an in-app card ([#297](https://github.com/kgoedecke/doop/issues/297)) ([c089fd6](https://github.com/kgoedecke/doop/commit/c089fd61b4bb2bc2cfb013c2f950050010d60b05))
* **desktop:** ship the macOS app on Chromium (CEF), replacing the WebKit app in place ([#423](https://github.com/kgoedecke/doop/issues/423)) ([ddea86b](https://github.com/kgoedecke/doop/commit/ddea86b528b585246000ca1b9cae8ce16635afcd))


### Bug Fixes

* **desktop:** give up on a stalled update download ([#430](https://github.com/kgoedecke/doop/issues/430)) ([0b1c1e1](https://github.com/kgoedecke/doop/commit/0b1c1e11becdf299df9a3edeebdb553f6c9748cb))

## [0.12.0](https://github.com/kgoedecke/doop/compare/desktop-v0.11.0...desktop-v0.12.0) (2026-11-04)


### Features

* **fonts:** hosted fonts in the Design panel, and fonts from this computer on the desktop ([#352](https://github.com/kgoedecke/doop/issues/352)) ([fcbdb5f](https://github.com/kgoedecke/doop/commit/fcbdb5fef89610246b3cb4f1f68177e972f9fb0e))


### Bug Fixes

* **sync:** preserve OSS migrations and complete shared font support ([7148e73](https://github.com/kgoedecke/doop/commit/7148e73675aa8eaa036987d932674a32962a8049))

## [0.11.0](https://github.com/kgoedecke/doop/compare/desktop-v0.10.0...desktop-v0.11.0) (2026-11-01)


### Features

* **desktop:** build and release the app for Linux ([#295](https://github.com/kgoedecke/doop/issues/295)) ([56d1174](https://github.com/kgoedecke/doop/commit/56d1174ca3214dcb263c2a0cb7fa76a961fa3331))

## [0.10.0](https://github.com/kgoedecke/doop/compare/desktop-v0.9.0...desktop-v0.10.0) (2026-10-31)


### Features

* **desktop:** update the app automatically from a signed feed ([#285](https://github.com/kgoedecke/doop/issues/285)) ([3298742](https://github.com/kgoedecke/doop/commit/329874207677d7cf4790b3231aab46fc7f9462e7))

## [0.9.0](https://github.com/kgoedecke/doop/compare/desktop-v0.8.0...desktop-v0.9.0) (2026-10-31)


### Features

* **desktop:** sign the Windows app and installer with Azure Artifact Signing ([#273](https://github.com/kgoedecke/doop/issues/273)) ([d47def3](https://github.com/kgoedecke/doop/commit/d47def3382a5080123722c16306c56ada33a04d9))

## [0.8.0](https://github.com/kgoedecke/doop/compare/desktop-v0.7.0...desktop-v0.8.0) (2026-10-30)


### Features

* **desktop:** follow new Claude models by alias, and pick the effort ([#251](https://github.com/kgoedecke/doop/issues/251)) ([bfcec7d](https://github.com/kgoedecke/doop/commit/bfcec7d318cf03df440a852844fd0033a05e5e47))


### Bug Fixes

* **desktop:** run the Claude Code the login shell runs, and let Settings choose one ([#271](https://github.com/kgoedecke/doop/issues/271)) ([eaf183b](https://github.com/kgoedecke/doop/commit/eaf183ba852bc078c89ed06ad5d8488c9543e4d2))
* **desktop:** run the newest Claude Code found, and say when it is too old ([#254](https://github.com/kgoedecke/doop/issues/254)) ([ba7b602](https://github.com/kgoedecke/doop/commit/ba7b6025450fc77b0390e50f145ee8ea67a090f8))

## [0.7.0](https://github.com/kgoedecke/doop/compare/desktop-v0.6.0...desktop-v0.7.0) (2026-10-26)


### Features

* **canvas:** add rulers and draggable snapping guides ([#372](https://github.com/kgoedecke/doop/issues/372)) ([fdbb07e](https://github.com/kgoedecke/doop/commit/fdbb07e562dbe4d4bd89396d778a9af219314be6))
* **desktop:** add macOS check for updates menu ([#350](https://github.com/kgoedecke/doop/issues/350)) ([f16644a](https://github.com/kgoedecke/doop/commit/f16644a1fc8e6b758bd85fb7d8355e5d2b939b28))


### Bug Fixes

* **desktop:** crisp Windows window icon ([#364](https://github.com/kgoedecke/doop/issues/364)) ([37214b8](https://github.com/kgoedecke/doop/commit/37214b8aa43fec5cb1f03eb1e1fd55655049ead8))

## [0.6.0](https://github.com/kgoedecke/doop/compare/desktop-v0.5.0...desktop-v0.6.0) (2026-10-21)


### Features

* **claude:** add direct connector setup and desktop extension ([#280](https://github.com/kgoedecke/doop/issues/280)) ([d058f12](https://github.com/kgoedecke/doop/commit/d058f123b831949725f87654148401b0d1cc1301))
* **desktop:** add automatic Codex MCP setup ([#289](https://github.com/kgoedecke/doop/issues/289)) ([3b5b090](https://github.com/kgoedecke/doop/commit/3b5b0906a932d1381c713ca9b7fb020553151ea5))

## [0.5.0](https://github.com/kgoedecke/doop/compare/desktop-v0.4.0...desktop-v0.5.0) (2026-10-13)


### Features

* **connect:** pick the agent first in Connect AI, nudge to connect a plan from the prompt bar ([#226](https://github.com/kgoedecke/doop/issues/226)) ([aa1442b](https://github.com/kgoedecke/doop/commit/aa1442bc9aa3e836fbe6025e6ad3ad85461e9c70))
* **desktop:** add a drag-to-Applications background to the macOS DMG ([#225](https://github.com/kgoedecke/doop/issues/225)) ([8f5ada5](https://github.com/kgoedecke/doop/commit/8f5ada56e7cbfe81efae646bede81e8e8e50bbcb))

## [0.4.0](https://github.com/kgoedecke/doop/compare/desktop-v0.3.0...desktop-v0.4.0) (2026-09-19)


### Features

* **agent:** add Claude CLI and API key providers ([#155](https://github.com/kgoedecke/doop/issues/155)) ([4bed23d](https://github.com/kgoedecke/doop/commit/4bed23da489bcb5345e483015c791b51ff30c81e))

## [0.3.0](https://github.com/kgoedecke/doop/compare/desktop-v0.2.1...desktop-v0.3.0) (2026-09-16)


### Features

* **analytics:** segment desktop-app sessions in PostHog ([#26](https://github.com/kgoedecke/doop/issues/26)) ([7d0a318](https://github.com/kgoedecke/doop/commit/7d0a318dde65a8876c7432a41c720a2189c9763b))
* **design:** move the app onto the Disc-D identity and editorial system ([df5a134](https://github.com/kgoedecke/doop/commit/df5a1346c68df7bef1e7c4953323356f00258c75))
* desktop shell (Tauri) with signed DMG releases ([#25](https://github.com/kgoedecke/doop/issues/25)) ([3f26286](https://github.com/kgoedecke/doop/commit/3f262866a90f8964cd63cf461372bcf35c9f26af))
* **desktop:** add Windows application support ([#112](https://github.com/kgoedecke/doop/issues/112)) ([2899cc3](https://github.com/kgoedecke/doop/commit/2899cc3c9d5fad5fee82529f78ae5a4f73a5eb61))
* **desktop:** ask where to save PNG/JPG exports with a native save panel ([#181](https://github.com/kgoedecke/doop/issues/181)) ([a42e8ee](https://github.com/kgoedecke/doop/commit/a42e8ee9f21af961adb60c8a546a0ded16f067cd))
* **desktop:** figma-style canvas tabs, overlay title bar, external links open in the browser ([#93](https://github.com/kgoedecke/doop/issues/93)) ([3dcc1a5](https://github.com/kgoedecke/doop/commit/3dcc1a5098b43413c9ba2412a19c197d7862e097))
* **desktop:** google, microsoft and sso sign-in through the system browser with a doop:// handoff ([#177](https://github.com/kgoedecke/doop/issues/177)) ([5b51765](https://github.com/kgoedecke/doop/commit/5b517654bdada4d41820f51f04037fd24bfaa501))


### Bug Fixes

* **desktop:** cmd+w closes the active tab instead of the app, logout lands on /auth ([#155](https://github.com/kgoedecke/doop/issues/155)) ([eaeebd2](https://github.com/kgoedecke/doop/commit/eaeebd2414679ba61ff46cdc17080c53582d1b92))
* **desktop:** let the tab strip drag the window on macOS ([#106](https://github.com/kgoedecke/doop/issues/106)) ([4309e7e](https://github.com/kgoedecke/doop/commit/4309e7e9b1269b8288cae3f925b8d01acbedcdbb)), closes [#95](https://github.com/kgoedecke/doop/issues/95)
* **desktop:** mailto and tel links open the system handler instead of being dropped ([#172](https://github.com/kgoedecke/doop/issues/172)) ([15385ee](https://github.com/kgoedecke/doop/commit/15385eec0a9806c314f981424b54e3ed345c5115))
* **desktop:** PNG/JPG exports download to ~/Downloads instead of opening in the window ([#178](https://github.com/kgoedecke/doop/issues/178)) ([115989f](https://github.com/kgoedecke/doop/commit/115989fae6652bcf7ad4e3be9a5b44bd1971ef08))
* **desktop:** regenerate app-icon.png on the Disc-D mark ([#103](https://github.com/kgoedecke/doop/issues/103)) ([5e10b49](https://github.com/kgoedecke/doop/commit/5e10b49671d6ca7822ec921d287cb2e5ff0826c1))
* **mcp:** bill agent comment replies to the connecting user, not the canvas owner ([5198236](https://github.com/kgoedecke/doop/commit/5198236d7ef2bd7e38068af1b4877f1d9ad66fee))

## [0.2.1](https://github.com/kgoedecke/doop/compare/desktop-v0.2.0...desktop-v0.2.1) (2026-09-10)


### Bug Fixes

* **desktop:** cmd+w closes the active tab instead of the app, logout lands on /auth ([#155](https://github.com/kgoedecke/doop/issues/155)) ([eaeebd2](https://github.com/kgoedecke/doop/commit/eaeebd2414679ba61ff46cdc17080c53582d1b92))

## [0.2.0](https://github.com/kgoedecke/doop/compare/desktop-v0.1.4...desktop-v0.2.0) (2026-09-09)


### Features

* **desktop:** add Windows application support ([#112](https://github.com/kgoedecke/doop/issues/112)) ([2899cc3](https://github.com/kgoedecke/doop/commit/2899cc3c9d5fad5fee82529f78ae5a4f73a5eb61))


### Bug Fixes

* **desktop:** let the tab strip drag the window on macOS ([#106](https://github.com/kgoedecke/doop/issues/106)) ([4309e7e](https://github.com/kgoedecke/doop/commit/4309e7e9b1269b8288cae3f925b8d01acbedcdbb)), closes [#95](https://github.com/kgoedecke/doop/issues/95)

## [0.1.4](https://github.com/kgoedecke/doop/compare/desktop-v0.1.3...desktop-v0.1.4) (2026-09-03)


### Bug Fixes

* **desktop:** regenerate app-icon.png on the Disc-D mark ([#103](https://github.com/kgoedecke/doop/issues/103)) ([5e10b49](https://github.com/kgoedecke/doop/commit/5e10b49671d6ca7822ec921d287cb2e5ff0826c1))

# ProxShare State Memory

## Current Session

### [2026-12-21] - Global P2P File Sharing via Native WebRTC DataChannels & Supabase Realtime Signaling
- **Decision**: Implemented cross-network (e.g., India <-> Australia) direct P2P file sharing using native Edge WebView2 / Chromium WebRTC (`RTCPeerConnection` + dual ordered reliable `RTCDataChannel`s: `proxshare-rpc` and `proxshare-data`) paired with Supabase Realtime Broadcast signaling (`proxshare-room-${roomCode}`, `broadcast: { self: false }`) and zero added Python C-extension dependencies. Kept all filesystem security, hidden/dotfile blocking (`403`), thumbnails/previews, and smart ZIP compression strictly in Python behind loopback-only `/api/local/rpc` and `/api/local/transfer/*` bridges. Added a gated loopback WebSocket signaling fallback (`WS /api/dev/signaling/{room_code}`, active only when `PROXSHARE_LOCAL_SIGNALING=1` or `VITE_DEV_AUTH_BYPASS=true`) for real local WebRTC E2E testing.
- **Key Deliverables**:
  - `desktop-backend/backend/filesystem.py`, `relay_client.py`, `api.py`: Added `stat`, `preview` alias, `proxshare_in_*.part` listing filter, `local_signaling` status flag, `POST /api/local/rpc`, `POST /api/local/transfer/activity`, `prepare-send` / `chunk` / `finalize`, `receive/start` / `chunk` / `finish` / `abort` (temp file inside safe destination dir, SHA-256 verification, `safe_extract_zip`), and gated `WS /api/dev/signaling/{room_code}`.
  - `desktop-ui/src/lib/webrtcConfig.ts`, `signaling.ts`, `webrtcTransport.ts`, `.env.example`, `vite-env.d.ts`: Default STUN servers + optional TURN env fallback (`VITE_TURN_URLS`, `VITE_TURN_USERNAME`, `VITE_TURN_CREDENTIAL`), unified Supabase/local-WS signaling adapter, strict 2-peer lock rejecting any 3rd peer with `403` (`"Session locked to 2 authenticated peers"`), 64 KB binary chunking with backpressure (`256 KB` low / `1 MB` high water), `pc.getStats()` direct vs relay detection, and clean teardown/code rotation.
  - `desktop-ui/src/api/client.ts`, `types/index.ts`, `App.tsx`, `HomeScreen.tsx`, `TitleBar.tsx`, `Pane.tsx`, `QuickPreviewModal.tsx`: Unified `lan` | `webrtc` transport layer, remote WebRTC thumbnail/preview Blob URL loading with revocation, animated `Local Network` | `Global P2P` segmented pill with 6-digit code & live status indicator, and `2-Peer Locked · LAN` / `Global P2P` / `Relayed` TitleBar badge.
- **Verification Results**:
  - `desktop-backend`: `python -m py_compile` clean across `filesystem.py`, `relay_client.py`, `api.py`.
  - `design-skills` `check_contrast`: All 8 Global P2P UI color pairs pass WCAG AA (`5.91:1` to `17.85:1`).
  - `desktop-ui`: `npm run lint` (`0` errors, `0` warnings) and `npm run build` (`tsc && vite build` clean -> `dist/assets/index-CV_S8-yw.css`, `dist/assets/index-Ce_O54Ib.js`).
  - Playwright LAN E2E (`test/e2e.test.ts`): Passed `1 passed (33.1s)` with zero regressions.
  - Playwright Global P2P WebRTC E2E (`test/webrtc-e2e.test.ts` with `PROXSHARE_LOCAL_SIGNALING=1` and `PROXSHARE_ZIP_THRESHOLD_BYTES=65536`): Passed `1 passed (22.8s)` verifying real `RTCPeerConnection` + `RTCDataChannel` pairing, `2-Peer Locked · Global P2P` badge, 3rd-peer `403` rejection, hidden/dotfile hiding and direct WebRTC RPC `403` rejection (exactly 2 expected 403s verified, 0 unexpected console/page/HTTP errors), remote thumbnail + lightbox loading (`480px`), full-duplex Push & Pull multi-file ZIP bundling (hidden/dotfiles excluded) and single large-file Auto-ZIP with SHA-256 match and zero leftover `.zip` files, and clean disconnect returning both peers to `HomeScreen`.
  - Snapshots verified: `test/snapshots/ui-home-global-p2p.png`, `test/snapshots/ui-workspace-webrtc.png`.
  - Zero inline comments confirmed across all created/modified source files.

### [2026-12-19] - Intercept `/?code=...` & `/auth/callback`, Server-Side Capture & Foreground Window Focus
- **Decision**: Fixed the system-browser OAuth handoff when Supabase redirects to `http://127.0.0.1:8765/?code=...` (or `/auth/callback?code=...`): added module-level `focus_app_window()` (`ShowWindow(hwnd, 9)` + `AttachThreadInput` / `SetForegroundWindow` fallback) in `webview_app.py`, shared `store_oauth_payload()` server-side capture in `api.py` on both `GET /` (when `code`/`error`/`error_description`/`token_hash` are present) and `GET /auth/callback`, replaced callback HTML with a branded **"You're signed in to ProxShare"** / **"Open ProxShare"** handoff page (calling `POST /api/auth/focus-window` and attempting `window.close()`, while still POSTing `#hash` implicit tokens to `/api/auth/oauth-complete`), disabled `detectSessionInUrl` inside `window.pywebview`, and updated `LoginScreen.tsx` to immediately clear its polling interval on payload receipt, surface errors inline, and call `focusDesktopWindow()` on sign-in.
- **Verification Results**:
  - `desktop-backend`: `python -m py_compile` clean on `api.py` and `webview_app.py`.
  - `desktop-ui`: `npm run lint` (`0` errors, `0` warnings) and `npm run build` (`tsc && vite build` clean -> `dist/assets/index-D5z-3kaf.css`, `dist/assets/index-8Qfo6Nkh.js`).
  - `desktop-ui` Playwright E2E (`npm run test`): Passed `1 passed (47.3s)` verifying `GET /?code=test-pkce-code` and `GET /auth/callback?code=test-pkce-code-2` return branded **Open ProxShare** handoff HTML (not `id="root"`), immediately enqueue PKCE codes into `/api/auth/oauth-pending` with single-pop drain, and `POST /api/auth/focus-window` returns `200 {"ok": true}`; zero console/page/unexpected HTTP errors.
  - Zero inline comments confirmed across all modified files.

### [2026-12-19] - System-Browser OAuth Handoff & Email Confirmation UX
- **Decision**: Moved desktop OAuth (Google, GitHub, Microsoft) to the OS default browser using PKCE (`flowType: 'pkce'`, `skipBrowserRedirect: true`) and a loopback-only callback handoff (`GET /auth/callback`, `POST /api/auth/oauth-complete`, `GET /api/auth/oauth-pending`) so PyWebView never gets blocked by Google or stuck on raw JSON; added `WindowAPI.open_external_url()` (strictly `https://` or `http://127.0.0.1`/`localhost`) and `WindowAPI.focus_window()`; added `emailRedirectTo` on signup/resend and a **Check your inbox** state with a 60-second resend cooldown timer on signup or `"Email not confirmed"` sign-in errors. Also fixed `App.tsx` `onAuthStateChange` to clear `user` only on `SIGNED_OUT` (preserving cached offline profiles when Supabase `.env` is active) and guarded cloud `trusted_devices` queries with a UUID check.
- **Verification Results**:
  - `desktop-backend`: `python -m py_compile` clean on `webview_app.py` and `api.py`.
  - Unit checks: `open_external_url` blocked `javascript:`, `file://`, and non-loopback `http://` while allowing `https://` and `http://127.0.0.1`; `TestClient` verified `/auth/callback`, single-pop `/api/auth/oauth-complete` → `/api/auth/oauth-pending`, error payloads, and `403` loopback guards.
  - `desktop-ui`: `npm run lint` (`0` errors, `0` warnings) and `npm run build` (`tsc && vite build` clean -> `dist/assets/index-D5z-3kaf.css`, `dist/assets/index-g6pGmEh-.js`).
  - `desktop-ui` Playwright E2E (`npm run test`): Passed `1 passed (40.4s)` with zero console, page, or unexpected HTTP errors (including with live `desktop-ui/.env` present).
  - Zero inline comments confirmed across all modified files.

### [2026-12-19] - Chunked Binary P2P Streaming, Smart ZIP Compression & Transfer Options Modal
- **Decision**: Replaced single-shot JSON/Base64 file transfer with 1 MB chunked binary streaming (`/api/p2p/stream/upload`, `/api/p2p/stream/download`, `/api/p2p/stream/bundle`) bound strictly to the 2-peer `session_token`, smart compression (`ZIP_DEFLATED` `compresslevel=6` for compressible types vs `ZIP_STORED` for already-compressed media/archives), automatic single large-file ZIP packaging above `LARGE_FILE_ZIP_THRESHOLD_BYTES` (`25 MB`, overridable via `PROXSHARE_ZIP_THRESHOLD_BYTES`) with auto-extraction and temp cleanup, hidden/dotfile skipping inside bundled folders, zip-slip protection on extraction, explicit `individual` vs `zip` bundle modes, frosted-glass `TransferOptionsModal.tsx`, `TransferRail` remembered-mode reset pill, and enhanced live `ActivityDrawer.tsx` stage/speed/ratio indicators.
- **Verification Results**:
  - Fixed `KeyError('name')` in `desktop-backend/backend/api.py` line `1230` (`entry["file"]["name"]` during `transfers_pull`).
  - Visual critique polish: updated `TransferOptionsModal.tsx` header to `Push → <Peer>` and `10 B+` when folders are included; updated `ActivityDrawer.tsx` to show `Saved >99%` when compression ratio rounds past `99.5%`; disabled collapsed archive-name inputs/toggles when `Transfer Individually` is selected.
  - `design-skills` `check_contrast`: All 10 modal/badge/surface pairs pass WCAG AA (`5.21:1` to `17.85:1`).
  - `desktop-backend`: `python -m py_compile` clean across `constants.py`, `transfer_zip.py`, `api.py`.
  - `desktop-ui`: `npm run lint` (`0` errors, `0` warnings) and `npm run build` (`tsc && vite build` clean -> `dist/assets/index-C_XZwgbH.css`, `dist/assets/index-Bme5JOy9.js`).
  - `desktop-ui` Playwright E2E (`npm run test` with `PROXSHARE_ZIP_THRESHOLD_BYTES=65536`): Passed `1 passed (42.8s)` covering clean login, 2-peer lock (`403`), hidden/dotfile blocking (`403`), thumbnails/lightbox, single-file Push/Pull, `TransferOptionsModal` ZIP bundle (confirming `.hidden_inside` and Windows-hidden `hidden_inside.txt` are excluded), `Transfer Individually` mode, and single large-file Auto-ZIP with SHA-256 match and zero leftover `.zip` files; zero console/page/unexpected HTTP errors.
  - Snapshots verified: `test/snapshots/ui-transfer-modal.png`, `test/snapshots/ui-activity-zip.png`.
  - Zero inline comments confirmed across all modified files.

### [2026-12-19] - Login Cleanup, New ProxShare Geometric Logo, Real Media Thumbnails & Lightbox
- **Decision**: Removed developer setup callout and offline footer copy from `LoginScreen.tsx`, designed and audited a custom interlocking geometric brand mark (`logo-design` `svg_audit.py` 100/100 score), propagated it across UI/favicon/tray/multi-size `icon.ico`, upgraded backend thumbnails to EXIF-transposed WebP/PNG cover crops + safe SVGs + `cv2`/`ffmpeg` video frame extraction, added color-coded file-type tiles (`PDF`, `MP3`, `ZIP`, docs, sheets, code) and a translucent Quick-Preview Lightbox (`Space` / click thumbnail / `Esc`).
- **Verification Results**:
  - `desktop-backend`: `py_compile` clean across `filesystem.py`, `relay_client.py`, `api.py`, `tray.py`; generated `desktop-backend/assets/icon.ico` (`26,812` bytes, `16–256px`) and `icon.png`.
  - `desktop-ui`: `npm run lint` (`0` errors, `0` warnings) and `npm run build` (`tsc && vite build` clean -> `dist/assets/index-Bt8k5838.css`, `dist/assets/index-BfggGRB2.js`).
  - `desktop-ui` Playwright E2E (`npm run test`): Passed `1 passed (35.2s)` with real photographic PNG, animated MP4 video (`cv2`), SVG, PDF, ZIP, MP3 fixtures; verified remote grid thumbnail loading, Quick-Preview Lightbox (`480×300`), `403` hidden-file blocking on `/api/thumbnail`, `/api/preview`, and `/api/transfers/pull`, and `403` 3rd-peer lockout with zero console/page/unexpected HTTP errors.
  - Snapshots verified: `ui-login.png`, `ui-workspace-list.png`, `ui-workspace-grid.png`, `ui-preview-modal.png`.
  - Verified zero inline comments across all modified source files.

### [2026-12-19] - Full Refactor to De-Branded Proximity PC-to-PC File Sharing (`ProxShare`)
- **Decision**: Completely removed all legacy factory/office/LogoSync/Control Print branding and hardcoded folders, refactored into a general-purpose direct proximity PC-to-PC full-duplex file-sharing app behind a single central `APP_NAME = "ProxShare"` constant (`desktop-backend/backend/constants.py`, `desktop-ui/src/config/constants.ts`), with Supabase Auth, automatic Laptop vs. Desktop hardware detection, UDP proximity discovery, direct P2P HTTP/WS RPC with optional relay fallback, strict 2-peer exclusive session locking (`403`), and backend-enforced dotfile + Windows hidden/system blocking (`403`).
- **Key Deliverables**:
  - `supabase/schema.sql`: `profiles` and `trusted_devices` tables with `handle_new_user()` trigger and strict per-user RLS policies.
  - `desktop-backend/backend/hardware.py`: `detect_capabilities()` via `psutil.sensors_battery()` + WMI `ChassisTypes` fallback; detects `laptop` vs `desktop`, `ethernet_lan`, `wifi`, `hotspot_capable`, `bluetooth`, and local IPv4 addresses.
  - `desktop-backend/backend/discovery.py`: `ProximityDiscovery` UDP multicast (`239.255.45.89:45889`) + broadcast discovery.
  - `desktop-backend/backend/session.py`: Strict 2-peer `SessionManager` with 6-digit pairing PIN, trusted fingerprint reconnect, ephemeral `session_token`, and `403` rejection of any 3rd peer.
  - `desktop-backend/backend/filesystem.py`: Unrestricted logical drive/home browsing with strict dotfile prefix + Windows `FILE_ATTRIBUTE_HIDDEN`/`FILE_ATTRIBUTE_SYSTEM` (`GetFileAttributesW`) enforcement raising `HiddenFileError` (`403`) across all operations.
  - `desktop-backend/backend/api.py` & `relay_client.py` & `webview_app.py` & `main.py`: Loopback-guarded management APIs, authenticated `/api/p2p/*` direct peer transport, relay fallback enforcing the same session/hidden checks, and `WindowAPI.pick_folder()`.
  - `desktop-ui/src/`: `LoginScreen` (Email/Password, Google, GitHub, Microsoft OAuth + offline profile cache + `VITE_DEV_AUTH_BYPASS`), adaptive `HomeScreen` (Laptop Mode vs Desktop Mode UI & polling interval), `TitleBar` (2-peer lock pill, Disconnect, account Sign Out, Windows controls), `Pane` (aligned header Search + sliding `[List | Grid]` switcher, short quick roots `Receive`/`Home`/`Downloads`/`Documents`/`C:`/`D:`, single-row toolbar with `Up`/`New Folder`/`Rename`/`Delete`/`Select All`), `TransferRail`, and `ActivityDrawer`.
- **Verification Results**:
  - `graphify update d:\LogoSync --no-cluster` + `explain` completed prior to refactoring (`4211` nodes, `7149` edges).
  - Python `py_compile` clean across all backend modules; unit checks verified `detect_capabilities()` (`laptop`, `192.168.0.104`), hidden/dot blocking, bad-PIN rejection, and 3rd-peer lockout.
  - `design-skills` `check_contrast`: All 9 UI color pairs pass WCAG AA (`5.91:1` to `17.85:1`).
  - `desktop-ui`: `npm run lint` (`0` errors, `0` warnings) and `npm run build` (`tsc && vite build` clean -> `dist/assets/index-Cg-nGhX9.css`, `dist/assets/index-B9zKgtYJ.js`).
  - `desktop-ui` Playwright E2E (`npm run test`): Passed `1 passed (27.7s)` covering Login (`ui-login.png`), adaptive Home Screen (`ui-home.png`), 2-peer PIN pairing, 3rd-peer `403` rejection on `/api/p2p/pair` and `/api/p2p/rpc`, `.secret_env` & Windows-hidden `403` pull rejection, New Folder/Rename/Delete, full-duplex Push/Pull, thumbnails, List/Grid toggle, Activity Drawer slide-up/down (`ui-activity-open.png`, `ui-workspace.png`), with zero console/page/unexpected HTTP errors.
  - Verified zero inline comments and zero legacy branding references across active source files.

## Remaining TODOs
- [ ] Supply live `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `desktop-ui/.env` and apply `supabase/schema.sql` to your Supabase project
- [ ] Run `desktop-backend\build.bat` to package `ProxShare.exe`
- [ ] Test multi-PC pairing across two physical Windows machines on LAN/Wi-Fi/Hotspot

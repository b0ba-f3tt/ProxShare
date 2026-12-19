# ProxShare Codebase Map

## Directory Structure

```
D:/LogoSync/
├── CODEBASE_MAP.md
├── STATE.md
├── supabase/
│   └── schema.sql
├── relay/
│   ├── relay_server.py
│   ├── requirements.txt
│   ├── Dockerfile
│   ├── render.yaml
│   └── .env.example
├── desktop-backend/
│   ├── main.py
│   ├── build.bat
│   ├── config.json.example
│   ├── pyproject.toml
│   ├── requirements.txt
│   ├── assets/
│   │   ├── icon.ico
│   │   └── icon.png
│   └── backend/
│       ├── __init__.py
│       ├── constants.py
│       ├── config.py
│       ├── hardware.py
│       ├── discovery.py
│       ├── session.py
│       ├── filesystem.py
│       ├── transfer_zip.py
│       ├── relay_client.py
│       ├── api.py
│       ├── webview_app.py
│       └── tray.py
├── desktop-ui/
│   ├── .env.example
│   ├── index.html
│   ├── package.json
│   ├── playwright.config.ts
│   ├── tsconfig.json
│   ├── vite.config.ts
│   ├── src/
│   │   ├── App.tsx
│   │   ├── main.tsx
│   │   ├── index.css
│   │   ├── vite-env.d.ts
│   │   ├── config/
│   │   │   └── constants.ts
│   │   ├── lib/
│   │   │   └── supabase.ts
│   │   ├── api/
│   │   │   └── client.ts
│   │   ├── hooks/
│   │   │   └── useRelayStatus.ts
│   │   ├── types/
│   │   │   └── index.ts
│   │   ├── utils/
│   │   │   └── helpers.ts
│   │   └── components/
│   │       ├── AppLogo.tsx
│   │       ├── TitleBar.tsx
│   │       ├── LoginScreen.tsx
│   │       ├── HomeScreen.tsx
│   │       ├── Pane.tsx
│   │       ├── QuickPreviewModal.tsx
│   │       ├── TransferOptionsModal.tsx
│   │       ├── TransferRail.tsx
│   │       └── ActivityDrawer.tsx
│   └── dist/
└── test/
    ├── e2e.test.ts
    └── snapshots/
        ├── ui-login.png
        ├── ui-home.png
        ├── ui-workspace-list.png
        ├── ui-workspace-grid.png
        ├── ui-preview-modal.png
        ├── ui-transfer-modal.png
        ├── ui-activity-zip.png
        ├── ui-workspace.png
        └── ui-activity-open.png
```

## Symbol Index

### `desktop-backend/`
- `backend/constants.py`: `APP_NAME = "ProxShare"`, `APP_SLUG`, `DISCOVERY_MAGIC`, `DISCOVERY_MULTICAST_GROUP`, `DISCOVERY_PORT`, `DEFAULT_PORT`, `CHUNK_SIZE_BYTES` (`1 MB`), `LARGE_FILE_ZIP_THRESHOLD_BYTES` (`25 MB`).
- `backend/config.py`: `Config` with `PROXSHARE_CONFIG` env support, dynamic hostname `peer_id`, and user-home `Downloads/ProxShare` default receive directory.
- `backend/hardware.py`: `detect_capabilities(force_refresh=False)` using `psutil.sensors_battery()` + WMI `Win32_SystemEnclosure.ChassisTypes` fallback, non-virtual IPv4 detection, `ethernet_lan`/`wifi`/`hotspot_capable`/`bluetooth`, stable `device_fingerprint`, and adaptive `transports`.
- `backend/discovery.py`: `ProximityDiscovery` UDP multicast (`239.255.45.89:45889`) + broadcast beacon listener/sender with stale pruning and `register_peer()` for local/direct announce.
- `backend/session.py`: `SessionManager`, `SessionLockedError`, `PairingAuthError`, `SessionAuthError` enforcing strict 2-peer exclusivity via 6-digit pairing PIN (`hmac.compare_digest`) or trusted fingerprint, ephemeral `session_token` bound to `peer_a`/`peer_b`, and PIN rotation on disconnect.
- `backend/filesystem.py`: `FileSystemEngine`, `HiddenFileError`, `assert_not_hidden_or_dot()`, `is_entry_hidden()` enforcing dotfile prefix and Windows `FILE_ATTRIBUTE_HIDDEN` (`0x2`) / `FILE_ATTRIBUTE_SYSTEM` (`0x4`) checks across `list_dir`, `mkdir`, `delete`, `rename`, `read_file`, `write_file`, `thumbnail` (EXIF-transposed WebP/PNG cover thumbnails, safe SVG previews, `cv2`/`ffmpeg` video frame extraction), and `media_preview`, plus unrestricted logical drive and quick-location `list_roots()`.
- `backend/transfer_zip.py`: Smart ZIP helper (`INCOMPRESSIBLE_EXTENSIONS`, `get_zip_threshold_bytes`, `choose_zip_method`, `default_archive_name`, `sanitize_archive_name`, `create_bundle_zip` with `ZIP_DEFLATED` `compresslevel=6` / `ZIP_STORED` and hidden/dotfile skipping, `safe_extract_zip` with zip-slip and dotfile protection).
- `backend/relay_client.py`: Optional WebSocket relay fallback delegating local/RPC actions through `FileSystemEngine` and `SessionManager` lock validation.
- `backend/api.py`: FastAPI backend exposing loopback-guarded management endpoints and authenticated direct P2P endpoints (`/api/p2p/*`).
- `backend/webview_app.py`: Frameless translucent Windows 11 `PyWebView` shell (`1240x780`, min `960x600`), DWM rounded corners (`33=2`) & Acrylic/Mica backdrop (`38=3/2`), module-level `focus_app_window()` (`ShowWindow` + `AttachThreadInput` foreground focus fallback), and `WindowAPI` (`minimize`, `toggle_maximize`, `close`, `pick_folder`, `open_external_url`, `focus_window`).
- `main.py`: `ProxShareApp` entry point supporting `--tray`, `--port`, `--host`, `--peer-id`, `--receive-dir`, `--no-discovery`, `--config`, `--debug`.

### `desktop-ui/`
- `src/config/constants.ts`: `APP_NAME = 'ProxShare'`, `APP_TAGLINE`, `DEV_AUTH_BYPASS`.
- `src/lib/supabase.ts`: `@supabase/supabase-js` client (`flowType: 'pkce'`, `detectSessionInUrl: !isPyWebViewContext`, `persistSession: true`), local session persistence, offline cached profile (`proxshare.auth.profile`), Email/Password with `emailRedirectTo` + `resendConfirmationEmail`, system-browser OAuth handoff (`skipBrowserRedirect` + `open_external_url`) for Google/GitHub/Microsoft (`azure`), `completeOAuthCallback`, `focusDesktopWindow`, and UUID-guarded `trusted_devices` cloud/local sync.
- `src/api/client.ts`: `ProxShareAPI` client using relative URLs.
- `src/components/AppLogo.tsx`: Custom geometric interlocking-node ProxShare brand mark supporting `sm`/`md`/`lg` sizes and `color`/`mono` variants.
- `src/components/LoginScreen.tsx`: Clean translucent sign-in / sign-up screen with 48px ProxShare hero mark, sliding tab pill, Email/Password form, inline waiting state (`Complete sign-in in your browser…` + `Cancel`) polling `/api/auth/oauth-pending`, **Check your inbox** confirmation banner with 60s resend cooldown, and Google/GitHub/Microsoft OAuth buttons.
- `src/components/QuickPreviewModal.tsx`: Translucent quick-preview lightbox overlay for images, SVGs, and videos with dimensions/size metadata and `Escape` close.
- `src/components/TransferOptionsModal.tsx`: Centered frosted-glass transfer mode dialog triggered for 2+ items or folders (`Bundle as Single ZIP` with editable name & `Keep as .zip` / `Auto-extract on arrival` toggle vs. `Transfer Individually`), keyboard navigation (`1`/`2`/arrows/`Space`/`Enter`/`Esc`), smooth enter/exit & expand animations, and `Remember for this session` checkbox.
- `src/components/HomeScreen.tsx`: Adaptive post-login Connection Hub displaying auto-detected `Laptop Mode` (Wi-Fi/Hotspot/Bluetooth) vs `Desktop Mode` (Ethernet/LAN & Direct IP only), Nearby Computers, live 6-digit pairing PIN + Direct Connect form, Trusted Devices strip, and Default Receive Folder picker.
- `src/components/TitleBar.tsx`: 44px draggable native titlebar with brand mark, 2-peer lock badge + Disconnect, Activity toggle, animated Refresh, account menu with Sign Out, and Windows caption controls.
- `src/components/Pane.tsx`: Unrestricted drive/folder browser with aligned header Search + sliding `[List | Grid]` switcher, quick roots (`Receive`, `Home`, `Downloads`, `Documents`, `C:`, `D:`), clickable monospace breadcrumbs, single-row toolbar (`Up`, `New Folder`, `Rename`, `Delete`, `Select All`), inline slide-down New Folder & Rename bars, thumbnails via `/api/thumbnail`, and cross-pane drag-and-drop.
- `src/components/TransferRail.tsx`: 88px center rail with directional hover/press animated `Push` and `Pull` buttons, contrast-safe count badges, and remembered session mode reset pill.
- `src/components/ActivityDrawer.tsx`: Always-mounted bottom slide-up/down drawer (`240ms cubic-bezier(0.16, 1, 0.3, 1)`), live `350ms` polling during active transfers, stage pills (`Compressing…`, `Transferring…`, `Extracting…`, `Completed`, `Failed`), `ZIP Bundle`/`Auto-ZIP` & `Saved` ratio badges, `MB/s` speed in `tabular-nums`, and `Clear`.

### `supabase/`
- `schema.sql`: `profiles` and `trusted_devices` tables, `handle_new_user()` trigger, and Row Level Security policies scoped to `auth.uid()`.

## REST & P2P Endpoints (`desktop-backend/backend/api.py`)
- `GET /api/status`
- `GET /api/system/capabilities` (loopback only)
- `GET /api/peers/nearby`, `POST /api/peers/announce` (loopback only)
- `GET /api/session`, `POST /api/session/pin/regenerate`, `POST /api/session/pair`, `POST /api/session/disconnect` (loopback only)
- `GET /api/settings/receive-dir`, `POST /api/settings/receive-dir` (loopback only)
- `GET /api/settings/trusted`, `POST /api/settings/trusted`, `DELETE /api/settings/trusted/{fingerprint}` (loopback only)
- `GET /api/fs/roots`, `GET /api/fs/list`, `POST /api/fs/mkdir`, `POST /api/fs/rename`, `DELETE /api/fs/item` (loopback only; `403` on hidden/dot paths)
- `GET /api/thumbnail` (loopback only; `mode=cover|contain`, `aspect=square|wide`; WebP/PNG/SVG + `cv2`/`ffmpeg` video frames; `403` on hidden/dot paths)
- `GET /api/preview` (loopback only; full image/SVG/video preview with `X-Media-Width`/`X-Media-Height` headers and CSP sandbox on SVG; `403` on hidden/dot paths)
- `POST /api/transfers/push`, `POST /api/transfers/pull`, `GET /api/transfers`, `POST /api/transfers/{id}/cancel`, `POST /api/transfers/clear` (loopback only; `mode: individual | zip`, `archive_name`, `auto_extract`, chunked binary streaming, large-file auto-ZIP)
- `GET /api/p2p/info` (public non-sensitive beacon metadata)
- `POST /api/p2p/pair`, `POST /api/p2p/rpc`, `POST /api/p2p/disconnect`, `WS /api/p2p/ws` (strict 2-peer lock; `403` for 3rd peer or hidden/dot paths)
- `POST /api/p2p/stream/upload`, `GET /api/p2p/stream/download`, `POST /api/p2p/stream/bundle` (authenticated 2-peer 1 MB chunked binary streaming; `403` for 3rd peer or hidden/dot paths; `BackgroundTask` temp ZIP cleanup)
- `GET /` (serves SPA `index.html`; when `code`, `error`, `error_description`, or `token_hash` query params are present, enforces loopback-only, captures payload server-side, and returns branded **Open ProxShare** handoff HTML)
- `GET /auth/callback` (loopback only; captures query params server-side immediately, handles `#hash` tokens via client POST to `/api/auth/oauth-complete`, and renders branded **Open ProxShare** handoff HTML calling `POST /api/auth/focus-window`)
- `POST /api/auth/oauth-complete`, `GET /api/auth/oauth-pending` (loopback only; in-memory single-pop pending callback payload with 300s expiry)
- `POST /api/auth/focus-window` (loopback only; invokes `focus_app_window()` and returns `{"ok": true}`)
- `GET /relay/status`, `GET /relay/peers` (optional relay fallback status)

## Build & Test Commands
```bash
cd desktop-ui && npm run lint && npm run build
cd desktop-ui && npm run test
cd desktop-backend && python main.py [--port PORT] [--host HOST] [--tray] [--no-discovery]
```

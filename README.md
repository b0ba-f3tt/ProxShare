# ProxShare

ProxShare is a proximity-based, full-duplex PC-to-PC file-sharing desktop application for Windows. It pairs two machines directly over local LAN, Wi-Fi, or Hotspot for full-speed transfers with a native Windows 11 Fluent interface, strict 2-peer session locking, and backend-enforced hidden-file protection.

## Features

* **Direct Proximity Transfers**: Discovers nearby computers over local UDP multicast/broadcast and transfers files over 1 MB chunked binary streams—independent of internet speed. Includes an optional WebSocket relay fallback.
* **Strict 2-Peer Exclusive Sessions**: Pairing requires a live 6-digit PIN or a previously approved trusted device handshake. Once locked, any third peer attempting to pair, browse, push, or pull is rejected with `403 Forbidden`.
* **Server-Side Hidden-File Security**: Dotfiles (`.`) and Windows `HIDDEN` / `SYSTEM` files are blocked across directory listings, previews, thumbnails, reads, writes, and ZIP bundles at the backend level.
* **Adaptive Hardware Mode**: Automatically detects laptop vs. desktop hardware at startup. Laptop Mode surfaces Wi-Fi, Hotspot, and Bluetooth controls; Desktop Mode streamlines to Ethernet/LAN and Direct IP with reduced background polling.
* **Smart ZIP Compression & Bundling**:
  * Single files over 25 MB are automatically packaged (`ZIP_DEFLATED` for compressible formats, `ZIP_STORED` for already-compressed media), streamed, and extracted on arrival with SHA-256 verification.
  * Selecting multiple files or folders opens a transfer dialog to either **Bundle as Single ZIP** (keep as `.zip` or auto-extract) or **Transfer Individually**.
* **Real Media Previews & Lightbox**: Aspect-preserving image thumbnails, extracted video frame previews (`.mp4`, `.mkv`, `.mov`, `.webm`, `.avi`), safe SVG previews, file-type tiles, and an instant Quick-Preview Lightbox (`Space` / click).
* **Supabase Authentication**: Email/Password sign-up with confirmation flow plus Google, GitHub, and Microsoft OAuth via system-browser PKCE handoff. Sessions persist locally so offline LAN transfers keep working once signed in.
* **Native Windows 11 Shell**: Frameless PyWebView window with DWM rounded corners, Acrylic translucency, system tray mode (`--tray`), and native folder picker.

## Architecture

```text
ProxShare/
├── desktop-backend/   # Python FastAPI server, PyWebView shell, P2P streaming, discovery & security
├── desktop-ui/        # React + TypeScript + Tailwind CSS + Vite frontend & Playwright E2E suite
├── supabase/          # Postgres schema (profiles, trusted_devices) with Row Level Security
└── relay/             # Optional Python WebSocket relay server for cross-network fallback
```

## Quick Start

### Prerequisites

* Python 3.10+
* Node.js 18+
* A Supabase project (for authentication and trusted device sync)

### 1. Configure Supabase

1. Run `supabase/schema.sql` in your Supabase **SQL Editor** to create the `profiles` and `trusted_devices` tables with RLS policies.
2. In **Authentication -> URL Configuration**, set **Site URL** to `http://127.0.0.1:8765` and add `http://127.0.0.1:8765/auth/callback` to **Redirect URLs**.
3. Enable **Email** and any desired OAuth providers (**Google**, **GitHub**, **Azure / Microsoft**) under **Authentication -> Sign In / Providers** using the Supabase callback URL `https://<project-ref>.supabase.co/auth/v1/callback`.
4. Copy `desktop-ui/.env.example` to `desktop-ui/.env` and fill in your project credentials:

```env
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<your-publishable-or-anon-key>
VITE_DEV_AUTH_BYPASS=false
```

### 2. Install Dependencies & Build the UI

```bash
cd desktop-backend
pip install -r requirements.txt

cd ../desktop-ui
npm install
npm run build
```

### 3. Run from Source

Launch the native desktop application:

```bash
cd desktop-backend
python main.py --port 8765
```

To run a headless background peer in the Windows system tray (useful for testing two peers locally):

```bash
cd desktop-backend
python main.py --port 8766 --tray
```

Optional frontend dev server:

```bash
cd desktop-ui
npm run dev
```

Optional WebSocket relay server:

```bash
cd relay
python relay_server.py
```

## Building `ProxShare.exe`

1. Build the production frontend bundle:

   ```bash
   cd desktop-ui
   npm run build
   ```
2. Package the standalone Windows executable:

   ```bash
   cd desktop-backend
   build.bat
   ```
3. The standalone executable is generated at `desktop-backend/dist/ProxShare.exe` (or `desktop-backend/build/dist/ProxShare.exe`).

## Usage

### Home Screen (Connection Hub)

* View your detected hardware mode (`Laptop Mode` or `Desktop Mode`), local IP address, and active network transports.
* Pick a peer from **Nearby Computers** or enter a peer's **IP Address + Port + 6-Digit Pairing Code** to establish a locked 2-peer session.
* Set your **Default Receive Folder** or reconnect quickly to saved **Trusted Devices**.

### Dual-Pane Transfer Workspace

* **Left Pane (`This PC`) & Right Pane (`Connected Peer`)**: Browse any drive or folder with quick-root shortcuts, live filtering, breadcrumbs, and List/Grid views.
* **Transfer Rail**: Use **Push ->** and **<- Pull** (or drag and drop between panes) to move files and folders.
* **Activity Drawer**: Track real-time transfer stages (`Compressing`, `Transferring`, `Extracting`, `Completed`), transfer speed (`MB/s`), and compression savings.

### System Tray

Right-click the ProxShare tray icon to open the main window, check status, or exit the application.

## Keyboard Shortcuts

* `Space`: Quick-preview selected image or video
* `Escape`: Close modal/lightbox or clear selection
* `Backspace`: Navigate to parent directory
* `Ctrl+R`: Refresh file lists
* `1` / `2` or Arrow keys (in Transfer Modal): Switch between **Bundle as Single ZIP** and **Transfer Individually**

## Configuration

Optional runtime settings can be configured in `config.json` (see `desktop-backend/config.json.example`) or via environment variables:

* `port`: Local HTTP/WebSocket API port (default: `8765`)
* `default_dir`: Default receive folder path
* `relay_url`: Optional WebSocket relay URL for remote fallback
* `PROXSHARE_ZIP_THRESHOLD_BYTES`: Override the large-file auto-ZIP threshold in bytes (default: `26214400` / 25 MB)

## Development & Verification

```bash
# Frontend lint & production build
cd desktop-ui
npm run lint
npm run build

# End-to-end Playwright suite (auth, 2-peer 403 lockout, hidden-file 403 blocking, thumbnails, chunked ZIP streaming)
npm run test
```

## Security Model

* All UI management and OAuth handoff routes are restricted to loopback (`127.0.0.1`).
* P2P RPC and binary streaming routes (`/api/p2p/*`) require a valid 2-peer ephemeral session token bound strictly to the paired peers.
* Path traversal, zip-slip archives, dotfile segments, and Windows hidden/system attributes are rejected server-side.

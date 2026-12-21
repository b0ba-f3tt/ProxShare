# ProxShare

ProxShare is a direct PC-to-PC full-duplex file-sharing desktop application built with Python FastAPI + PyWebView/Edge WebView2 and React + TypeScript + Tailwind CSS. It supports both **Local Network (LAN/Wi-Fi/Hotspot)** direct pairing and **Global P2P (cross-network)** transfers via native browser WebRTC DataChannels and Supabase Realtime Broadcast signaling.

## Architecture

- **`desktop-backend/`**: FastAPI loopback backend handling filesystem security (dotfile and Windows `FILE_ATTRIBUTE_HIDDEN`/`FILE_ATTRIBUTE_SYSTEM` blocking with `403`), media thumbnails/previews, smart chunked ZIP compression/extraction, hardware mode detection (Laptop vs. Desktop), UDP proximity discovery, strict 2-peer locking, and PyWebView system tray shell.
- **`desktop-ui/`**: React + TypeScript + Tailwind CSS frontend with Supabase Auth (Email/Password + system-browser OAuth handoff), unified `lan` | `webrtc` transport client, native `RTCPeerConnection` + `RTCDataChannel` Global P2P engine (`proxshare-rpc` and `proxshare-data` with backpressure flow control), and dual-pane Explorer UI.
- **`relay/`**: Optional Python WebSocket broker fallback.
- **`supabase/`**: `schema.sql` with `profiles` and `trusted_devices` tables and RLS policies.

## Global P2P WebRTC & TURN Configuration

Global P2P requires **zero extra Python C-extension dependencies** so `ProxShare.exe` stays lightweight for PyInstaller packaging.

- **Signaling**: Production uses Supabase Realtime Broadcast (`proxshare-room-{6-digit-code}`, `self: false`). Enable **Realtime** in your Supabase project dashboard.
- **Default STUN servers**: `stun:stun.l.google.com:19302`, `stun:stun1.l.google.com:19302`, `stun:stun.cloudflare.com:3478`.
- **Optional TURN relay fallback** (for strict symmetric NAT / corporate firewalls) in `desktop-ui/.env`:
  ```env
  VITE_SUPABASE_URL=
  VITE_SUPABASE_ANON_KEY=
  VITE_DEV_AUTH_BYPASS=false
  VITE_TURN_URLS=turn:your-turn.example.com:3478,turns:your-turn.example.com:5349
  VITE_TURN_USERNAME=
  VITE_TURN_CREDENTIAL=
  VITE_LOCAL_SIGNALING_URL=
  ```
- **Local dev / E2E signaling relay**: Loopback WebSocket `WS /api/dev/signaling/{room_code}` activates only when `PROXSHARE_LOCAL_SIGNALING=1` or `VITE_DEV_AUTH_BYPASS=true`.

## Quick Start

### Running from Source

1. **Desktop UI Build**:
   ```bash
   cd desktop-ui
   npm run build
   ```
2. **Desktop Backend**:
   ```bash
   cd desktop-backend
   python main.py [--port PORT] [--host HOST] [--tray] [--no-discovery]
   ```

### Building the Executable

```bash
cd desktop-ui && npm run build
cd ../desktop-backend && build.bat
```

## Verification

- Backend syntax check: `python -m py_compile desktop-backend/backend/*.py`
- Frontend lint & build: `cd desktop-ui && npm run lint && npm run build`
- Playwright E2E (LAN + Global P2P WebRTC): `cd desktop-ui && npm run test`
  - `test/e2e.test.ts`: Local LAN pairing, OAuth handoff, thumbnails/lightbox, 2-peer lock (`403`), hidden/dotfile blocking (`403`), chunked ZIP streaming.
  - `test/webrtc-e2e.test.ts`: Real two-peer `RTCPeerConnection` + `RTCDataChannel` pairing across browser contexts, 3rd-peer `403` lockout, remote thumbnail/lightbox loading over WebRTC, direct RPC `403` security assertions, full-duplex Push/Pull ZIP Bundle & Auto-ZIP with SHA-256 verification.

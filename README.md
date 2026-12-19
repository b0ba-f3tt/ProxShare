# LogoSync

LogoSync is an industrial-grade desktop utility for synchronizing and transferring logo files (like .bmp plywood logos) between different workstations (e.g., Office-PC and ControlPrint-PC) via a secure relay layer.

## Architecture

LogoSync is built with a modern monorepo architecture:
- **relay/**: A Python-based WebSocket broker that facilitates communication between peers.
- **desktop-backend/**: A Python FastAPI backend that handles filesystem operations and system tray integration.
- **desktop-ui/**: A React + TypeScript + Tailwind CSS frontend for a polished user experience.

## Quick Start

### Running from Source

1. **Relay Server**:
   ```bash
   cd relay
   python relay_server.py
   ```

2. **Desktop Backend**:
   ```bash
   cd desktop-backend
   python main.py --port 8765 --config build/config.office.json
   ```

3. **Desktop UI (Dev Mode)**:
   ```bash
   cd desktop-ui
   npm run dev
   ```

### Building the Executable

To create a standalone Windows executable:
1. Ensure `desktop-ui` is built: `cd desktop-ui && npm run build`
2. Run the build script: `cd desktop-backend && build.bat`
3. The executable will be available at `desktop-backend/build/dist/LogoSync.exe`.

## Usage Instructions

### Main Interface
- **Dual Pane Layout**: Browse your local filesystem on the left and a remote peer's filesystem on the right.
- **Transfer Rail**: Use the Push and Pull buttons in the center to move files between machines.
- **Auto-Dated Orders**: Create folders automatically named with the current date for organized logo storage.
- **Thumbnail Support**: Instant previews for `.bmp` and `.png` logo files.

### System Tray
- LogoSync runs in the background. Right-click the tray icon to:
  - Open the Main Window
  - View Status
  - Exit Application

### Configuration
Edit `config.json` (or use the examples in `build/`) to customize:
- `relay_url`: URL of the relay server
- `peer_id`: Unique identifier for the workstation
- `default_dir`: Starting directory for browsing
- `port`: Local API port

## Keyboard Shortcuts
- `Ctrl+R`: Refresh file lists
- `Escape`: Clear selection
- `Backspace`: Navigate to parent directory

## Technical Details
- **Communication**: JSON-RPC 2.0 over WebSockets.
- **Security**: Token-based authentication for relay connections.
- **Deployment**: Relay can be deployed via Docker or Render.com.

## Development
- **Testing**: Run E2E tests with `npm run test` in the `desktop-ui` directory.
- **Linting**: Run `npm run lint` in `desktop-ui`.

---
🤖 Generated with [Claude Code](https://claude.com/claude-code)

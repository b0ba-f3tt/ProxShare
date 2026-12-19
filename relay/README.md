# LogoSync WebSocket Relay

FastAPI-based WebSocket cloud relay for real-time peer communication with JSON-RPC file operations.

## Features

- WebSocket transport for real-time peer-to-peer communication via relay
- JSON-RPC 2.0 method dispatch for remote file operations
- Automatic peer presence broadcasting
- Clean reconnect/replace handling for duplicate peer IDs
- Token-based authentication via `RELAY_TOKEN` environment variable
- Health check endpoint with token authentication
- Support for file thumbnails via PIL/Pillow
- Generous frame size limits
- One-click cloud deployment via Render

## Endpoints

### GET /
Interactive HTML test client for rapid debugging and testing.

### GET /health?token=
Health check endpoint that verifies token authentication and returns server status.

### GET /api/peers
List all active peers with last seen timestamps.

### WS /ws/{peer_id}?token=
WebSocket endpoint for peer communication. Each peer has a unique `peer_id`.

## RPC Methods

### list_dir
List directory contents from peer's filesystem.

```json
{
  "jsonrpc": "2.0",
  "method": "list_dir",
  "params": {"path": "/"},
  "id": 1
}
```

### mkdir
Create a new directory.

```json
{
  "jsonrpc": "2.0",
  "method": "mkdir",
  "params": {"path": "/new_folder"},
  "id": 2
}
```

### write_file
Write content to a file.

```json
{
  "jsonrpc": "2.0",
  "method": "write_file",
  "params": {"path": "/test.txt", "content": "Hello, world!"},
  "id": 3
}
```

### read_file
Read file content.

```json
{
  "jsonrpc": "2.0",
  "method": "read_file",
  "params": {"path": "/test.txt"},
  "id": 4
}
```

### delete_entry
Delete a file or directory.

```json
{
  "jsonrpc": "2.0",
  "method": "delete_entry",
  "params": {"path": "/test.txt", "is_dir": false},
  "id": 5
}
```

### thumbnail
Generate a base64 thumbnail image of a file.

```json
{
  "jsonrpc": "2.0",
  "method": "thumbnail",
  "params": {
    "path": "/image.png",
    "size_mb": 1,
    "aspect_ratio": "4:3"
  },
  "id": 6
}
```

## Local Development

### Install Dependencies
```bash
pip install -r requirements.txt
```

### Set Environment Variables
```bash
export RELAY_TOKEN=your-secret-relay-token-here
export HEALTH_TOKEN=your-secret-health-token-here
```

### Run Server
```bash
python relay_server.py
# or
uvicorn relay_server:app --host 0.0.0.0 --port 8000
```

### Access Web Client
Open http://localhost:8000 in a web browser.

### Test WebSocket Connection
```python
import asyncio
import websockets
import json

async def test_connection():
    uri = "ws://localhost:8000/ws/test-peer?token=your-secret-relay-token-here"
    async with websockets.connect(uri) as websocket:
        await websocket.send(json.dumps({
            "type": "peers"
        }))
        response = await websocket.recv()
        print(response)

asyncio.run(test_connection())
```

## Deployment

### Docker
```bash
docker build -t logosync-relay .
docker run -p 8000:8000 --env-file .env logosync-relay
```

### Render.com
The `render.yaml` file provides one-click deployment configuration. Simply push to a Git repository and import the project on Render.

## Architecture

- **FastAPI**: High-performance async web framework for WebSocket and HTTP endpoints
- **Uvicorn**: ASGI server implementation
- **WebSockets**: Twisted-based WebSocket transport for real-time communication
- **JSON-RPC 2.0**: JSON remote procedure call protocol for method dispatch
- **PIL/Pillow**: Image processing for thumbnail generation

The relay maintains a dictionary of active peers and routes messages between them. Each connected peer has a unique ID for addressing and receives presence broadcasts when other peers connect or disconnect.

## Security Note

- Always change the default `RELAY_TOKEN` and `HEALTH_TOKEN` in production
- Use environment variables for secrets, never hardcode them
- Health check should be protected with a separate `HEALTH_TOKEN`
- Consider adding rate limiting and IP whitelisting for production workloads

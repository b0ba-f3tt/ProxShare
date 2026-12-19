import os
import json
from typing import Dict
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Query
import uvicorn

RELAY_TOKEN = os.environ.get("RELAY_TOKEN", "dev-token-please-change-in-production")

app = FastAPI()
peers: Dict[str, WebSocket] = {}


async def broadcast_peers():
    payload = json.dumps({"type": "peers", "peers": sorted(peers.keys())})
    for ws in list(peers.values()):
        try:
            await ws.send_text(payload)
        except Exception:
            pass


@app.get("/health")
def health():
    return {"status": "ok", "online_peers": sorted(peers.keys())}


@app.get("/api/peers")
def api_peers():
    return {"peers": sorted(peers.keys())}


@app.websocket("/ws/{peer_id}")
async def websocket_endpoint(websocket: WebSocket, peer_id: str, token: str = Query(default="")):
    if token != RELAY_TOKEN:
        await websocket.close(code=1008)
        return

    await websocket.accept()
    peers[peer_id] = websocket
    await broadcast_peers()

    try:
        while True:
            raw = await websocket.receive_text()
            msg = json.loads(raw)
            msg_type = msg.get("type")

            if msg_type == "heartbeat":
                await websocket.send_text(json.dumps({"type": "pong"}))
                continue

            if msg_type == "handshake":
                await broadcast_peers()
                continue

            target = msg.get("to")
            if not target:
                continue

            msg["from"] = peer_id
            target_ws = peers.get(target)
            if target_ws:
                try:
                    await target_ws.send_text(json.dumps(msg))
                except Exception:
                    if msg_type == "req":
                        err = {
                            "type": "res",
                            "id": msg.get("id"),
                            "ok": False,
                            "error": f"Peer '{target}' is offline"
                        }
                        await websocket.send_text(json.dumps(err))
            elif msg_type == "req":
                err = {
                    "type": "res",
                    "id": msg.get("id"),
                    "ok": False,
                    "error": f"Peer '{target}' is offline"
                }
                await websocket.send_text(json.dumps(err))
    except Exception:
        pass
    finally:
        if peers.get(peer_id) is websocket:
            del peers[peer_id]
        await broadcast_peers()


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    uvicorn.run(app, host="0.0.0.0", port=port)

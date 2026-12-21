import asyncio
import json
import logging
import time
import uuid
from typing import Dict, List, Optional

import websockets

from backend.filesystem import FileSystemEngine, HiddenFileError
from backend.session import PairingAuthError, SessionAuthError, SessionLockedError, SessionManager


class RelayClient:
    def __init__(
        self,
        config,
        fs_engine: Optional[FileSystemEngine] = None,
        session_manager: Optional[SessionManager] = None,
    ):
        self.config = config
        self.fs = fs_engine or FileSystemEngine(config.default_dir)
        self.session = session_manager
        self.logger = logging.getLogger(__name__)
        self.websocket = None
        self.connected = False
        self.online_peers: List[str] = []
        self.last_heartbeat = 0.0
        self.latency_ms = 0
        self.pending: Dict[str, asyncio.Future] = {}
        self._stop = False

    def _build_ws_url(self) -> str:
        base = self.config.relay_url.strip().rstrip("/")
        if not base:
            return ""
        if "?token=" in base:
            return base
        if "/ws/" not in base:
            if not base.endswith("/ws"):
                base = f"{base}/ws"
            base = f"{base}/{self.config.peer_id}"
        return f"{base}?token={self.config.token}"

    def execute_local(self, action: str, payload: dict):
        if action == "list_roots":
            return self.fs.list_roots()
        if action == "list_folders":
            return self.fs.list_roots()
        if action == "list_dir":
            return self.fs.list_dir(payload.get("path", ""))
        if action == "mkdir":
            return self.fs.mkdir(
                payload.get("parent_dir") or payload.get("parent_path", ""),
                payload.get("folder_name") or payload.get("name", ""),
            )
        if action == "delete":
            return self.fs.delete(payload.get("path", ""))
        if action == "rename":
            return self.fs.rename(
                payload.get("old_path", ""),
                payload.get("new_name", ""),
            )
        if action == "write_file":
            return self.fs.write_file(
                payload.get("target_dir", ""),
                payload["filename"],
                payload["content_b64"],
            )
        if action == "read_file":
            return self.fs.read_file(payload.get("file_path") or payload.get("path", ""))
        if action == "thumbnail":
            return self.fs.thumbnail(
                payload.get("file_path") or payload.get("path", ""),
                int(payload.get("max_size", 240)),
                str(payload.get("mode", "cover")),
                str(payload.get("aspect", "square")),
            )
        if action == "media_preview" or action == "preview":
            return self.fs.media_preview(payload.get("file_path") or payload.get("path", ""))
        if action == "stat":
            return self.fs.stat(payload.get("path") or payload.get("file_path", ""))
        raise ValueError(f"Unknown action: {action}")

    async def send_rpc(
        self,
        target_peer: str,
        action: str,
        payload: dict,
        timeout: float = 30.0,
        session_token: str = "",
    ):
        if not self.connected or not self.websocket:
            raise ConnectionError("Not connected to relay server")

        req_id = str(uuid.uuid4())
        loop = asyncio.get_running_loop()
        fut = loop.create_future()
        self.pending[req_id] = fut

        message = {
            "type": "req",
            "id": req_id,
            "to": target_peer,
            "action": action,
            "payload": payload,
            "session_token": session_token,
        }

        try:
            await self.websocket.send(json.dumps(message))
            res = await asyncio.wait_for(fut, timeout=timeout)
            if not res.get("ok"):
                err_msg = res.get("error", "Remote peer error")
                if res.get("code") == 403:
                    raise HiddenFileError(err_msg)
                raise RuntimeError(err_msg)
            return res.get("data")
        finally:
            self.pending.pop(req_id, None)

    async def _heartbeat_loop(self, ws):
        while self.connected and self.websocket is ws:
            try:
                t0 = time.time()
                await ws.send(json.dumps({"type": "heartbeat", "peer_id": self.config.peer_id}))
                self.last_heartbeat = t0
                await asyncio.sleep(20)
            except Exception:
                break

    async def _handle_incoming_req(self, msg: dict):
        action = msg.get("action", "")
        payload = msg.get("payload", {})
        sender = msg.get("from", "")

        if action == "pair_request" and self.session is not None:
            return self.session.pair_as_host(
                requester_peer_id=sender,
                requester_name=str(payload.get("device_name") or sender),
                requester_device_type=str(payload.get("device_type") or "desktop"),
                requester_ip=str(payload.get("ip") or "relay"),
                requester_port=int(payload.get("port") or 0),
                pin=str(payload.get("pin") or ""),
                requester_fingerprint=str(payload.get("device_fingerprint") or ""),
                transport="relay",
            )

        if self.session is not None:
            self.session.authorize_peer_request(sender, str(msg.get("session_token") or ""))

        if action == "disconnect":
            if self.session is not None:
                self.session.disconnect()
            return {"disconnected": True}

        return await asyncio.to_thread(self.execute_local, action, payload)

    async def run_forever(self):
        ws_url = self._build_ws_url()
        if not ws_url:
            return
        delay = 1

        while not self._stop:
            try:
                self.logger.info(f"Connecting to relay: {ws_url}")
                async with websockets.connect(ws_url, max_size=52428800, ping_interval=None) as ws:
                    self.websocket = ws
                    self.connected = True
                    self.last_heartbeat = time.time()
                    delay = 1
                    await ws.send(json.dumps({"type": "handshake", "peer_id": self.config.peer_id}))
                    hb_task = asyncio.create_task(self._heartbeat_loop(ws))
                    try:
                        async for raw in ws:
                            msg = json.loads(raw)
                            msg_type = msg.get("type")

                            if msg_type == "pong":
                                self.latency_ms = int((time.time() - self.last_heartbeat) * 1000)
                            elif msg_type == "peers":
                                self.online_peers = [
                                    p for p in msg.get("peers", []) if p != self.config.peer_id
                                ]
                            elif msg_type == "req":
                                req_id = msg.get("id")
                                sender = msg.get("from")
                                try:
                                    data = await self._handle_incoming_req(msg)
                                    reply = {
                                        "type": "res",
                                        "id": req_id,
                                        "to": sender,
                                        "ok": True,
                                        "data": data,
                                    }
                                except (HiddenFileError, SessionLockedError, PairingAuthError, SessionAuthError) as exc:
                                    reply = {
                                        "type": "res",
                                        "id": req_id,
                                        "to": sender,
                                        "ok": False,
                                        "code": 403,
                                        "error": str(exc),
                                    }
                                except Exception as exc:
                                    reply = {
                                        "type": "res",
                                        "id": req_id,
                                        "to": sender,
                                        "ok": False,
                                        "error": str(exc),
                                    }
                                await ws.send(json.dumps(reply))
                            elif msg_type == "res":
                                req_id = msg.get("id")
                                fut = self.pending.get(req_id)
                                if fut and not fut.done():
                                    fut.set_result(msg)
                    finally:
                        hb_task.cancel()
            except Exception as exc:
                self.logger.debug(f"Relay connection closed: {exc}")
            finally:
                self.connected = False
                self.websocket = None
                self.online_peers = []
                for fut in list(self.pending.values()):
                    if not fut.done():
                        fut.set_result({"ok": False, "error": "Relay disconnected"})
                self.pending.clear()

            if not self._stop:
                await asyncio.sleep(delay)
                delay = min(delay * 2, 16)

    async def disconnect(self):
        self._stop = True
        self.connected = False
        if self.websocket:
            try:
                await self.websocket.close()
            except Exception:
                pass

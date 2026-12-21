import asyncio
import base64
import hashlib
import html
import json
import logging
import os
import re
import shutil
import sys
import tempfile
import time
import uuid
from pathlib import Path
from typing import Dict, List, Optional
from urllib.parse import quote, unquote

import httpx
from fastapi import FastAPI, HTTPException, Query, Request, Response, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.background import BackgroundTask

from backend.constants import APP_NAME, CHUNK_SIZE_BYTES
from backend.filesystem import FileSystemEngine, HiddenFileError, assert_not_hidden_or_dot
from backend.session import PairingAuthError, SessionAuthError, SessionLockedError, SessionManager
from backend.transfer_zip import (
    create_bundle_zip,
    default_archive_name,
    get_zip_threshold_bytes,
    safe_extract_zip,
    sanitize_archive_name,
)

logger = logging.getLogger(__name__)


def encode_id(side: str, path: str) -> str:
    raw = f"{side}::{path}".encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii")


def decode_id(item_id: str):
    try:
        decoded = base64.urlsafe_b64decode(item_id.encode("ascii")).decode("utf-8")
        if "::" in decoded:
            side, path = decoded.split("::", 1)
            return side, path
    except Exception:
        pass
    return "local", item_id


class PairRequestBody(BaseModel):
    ip: str = ""
    port: int = 8765
    pin: str = ""
    transport: str = "direct"
    peer_id: str = ""


class P2PPairBody(BaseModel):
    peer_id: str
    device_name: str = ""
    device_type: str = "desktop"
    device_fingerprint: str = ""
    ip: str = ""
    port: int = 8765
    pin: str = ""


class P2PRpcBody(BaseModel):
    action: str
    payload: Dict = {}


class MkdirBody(BaseModel):
    side: str = "local"
    parent_path: str
    name: str


class RenameBody(BaseModel):
    side: str = "local"
    old_path: str
    new_name: str


class TransferPushBody(BaseModel):
    paths: List[str]
    target_dir: str = ""
    mode: str = "individual"
    archive_name: str = ""
    auto_extract: bool = False


class TransferPullBody(BaseModel):
    paths: List[str]
    target_dir: str = ""
    mode: str = "individual"
    archive_name: str = ""
    auto_extract: bool = False


class P2PBundleBody(BaseModel):
    paths: List[str]
    archive_name: str = ""


class ReceiveDirBody(BaseModel):
    path: str


class TrustedDeviceBody(BaseModel):
    device_fingerprint: str
    device_name: str
    device_type: str = "desktop"
    last_ip: str = ""
    last_port: int = 8765


class OAuthCompleteBody(BaseModel):
    code: str = ""
    access_token: str = ""
    refresh_token: str = ""
    token_type: str = ""
    token_hash: str = ""
    error: str = ""
    error_description: str = ""


class LocalRpcBody(BaseModel):
    action: str = ""
    method: str = ""
    payload: Optional[Dict] = None
    params: Optional[Dict] = None


class LocalPrepareSendBody(BaseModel):
    paths: List[str]
    mode: str = "individual"
    archive_name: str = ""
    auto_extract: bool = False


class LocalReceiveStartBody(BaseModel):
    target_dir: str = ""
    filename: str
    auto_extract: bool = False
    expected_sha256: str = ""
    mode: str = "individual"
    direction: str = "pull"
    from_name: str = ""
    to_name: str = ""
    original_size: int = 0
    compressed_size: int = 0
    ratio_saved: float = 0.0
    archive_name: str = ""
    file_count: int = 1
    compression_mode: str = "none"
    source_path: str = ""
    record_activity: bool = True
    activity_id: str = ""


class LocalReceiveFinishBody(BaseModel):
    sha256: str = ""
    auto_extract: Optional[bool] = None
    mode: str = ""
    speed_mbps: float = 0.0
    record_activity: bool = True


class LocalActivityBody(BaseModel):
    id: str = ""
    name: str
    path: str = ""
    direction: str = "push"
    from_name: str = ""
    to_name: str = ""
    status: str = "transferring"
    stage: str = "transferring"
    progress: int = 0
    speed_mbps: float = 0.0
    mode: str = "individual"
    original_size: int = 0
    compressed_size: int = 0
    ratio_saved: float = 0.0
    archive_name: str = ""
    auto_extracted: bool = False
    file_count: int = 1
    compression_mode: str = "none"
    target_dir: str = ""
    sha256: str = ""


def _local_signaling_enabled() -> bool:
    flag = os.environ.get("PROXSHARE_LOCAL_SIGNALING", "").strip().lower()
    bypass = os.environ.get("VITE_DEV_AUTH_BYPASS", "").strip().lower()
    return flag in ("1", "true", "yes") or bypass in ("1", "true", "yes")


_ROOM_CODE_RE = re.compile(r"^[A-Za-z0-9_-]{4,32}$")


def _render_oauth_callback_html(
    initial_title: str,
    initial_message: str,
    is_error: bool = False,
    server_captured: bool = False,
) -> str:
    safe_title = html.escape(initial_title, quote=False)
    safe_message = html.escape(initial_message, quote=False)
    msg_class = "error" if is_error else ""
    captured_flag = "true" if server_captured else "false"
    btn_label = "Return to ProxShare" if is_error else "Open ProxShare"
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ProxShare Sign-In</title>
  <style>
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    body {{
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
      background: linear-gradient(135deg, #e2e8f0 0%, #f8fafc 55%, #e2e8f0 100%);
      color: #0f172a;
    }}
    .card {{
      width: 100%;
      max-width: 400px;
      padding: 30px 28px;
      border-radius: 14px;
      background: rgba(255, 255, 255, 0.88);
      backdrop-filter: blur(20px);
      border: 1px solid rgba(15, 23, 42, 0.12);
      box-shadow: 0 18px 44px rgba(15, 23, 42, 0.10), inset 0 1px 0 rgba(255, 255, 255, 0.92);
      text-align: center;
    }}
    .mark {{
      width: 52px;
      height: 52px;
      border-radius: 14px;
      margin: 0 auto 16px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: rgba(15, 23, 42, 0.04);
      border: 1px solid rgba(15, 23, 42, 0.10);
    }}
    h1 {{
      font-size: 18px;
      font-weight: 600;
      letter-spacing: -0.015em;
      margin-bottom: 8px;
    }}
    p {{
      font-size: 13px;
      line-height: 1.5;
      color: #475569;
    }}
    .error {{
      color: #b91c1c;
    }}
    .actions {{
      margin-top: 20px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
    }}
    button {{
      min-width: 180px;
      height: 36px;
      padding: 0 18px;
      border: none;
      border-radius: 8px;
      background: #1d4ed8;
      color: #ffffff;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.12);
      transition: background-color 140ms ease, transform 100ms ease;
    }}
    button:hover {{ background: #1e40af; }}
    button:active {{ transform: scale(0.97); }}
    .hint {{
      font-size: 11.5px;
      color: #64748b;
    }}
  </style>
</head>
<body>
  <div class="card">
    <div class="mark">
      <svg width="28" height="28" viewBox="0 0 256 256" aria-hidden="true">
        <path d="M24 68C24 43.7 43.7 24 68 24H136C151.5 24 164 36.5 164 52C164 67.5 151.5 80 136 80H80V136C80 151.5 67.5 164 52 164C36.5 164 24 151.5 24 136V68Z" fill="#0F172A"/>
        <path d="M232 188C232 212.3 212.3 232 188 232H120C104.5 232 92 219.5 92 204C92 188.5 104.5 176 120 176H176V120C176 104.5 188.5 92 204 92C219.5 92 232 104.5 232 120V188Z" fill="#1D4ED8"/>
        <path d="M120.2 100.2C124.5 95.9 131.5 95.9 135.8 100.2L155.8 120.2C160.1 124.5 160.1 131.5 155.8 135.8L135.8 155.8C131.5 160.1 124.5 160.1 120.2 155.8L100.2 135.8C95.9 131.5 95.9 124.5 100.2 120.2Z" fill="#1D4ED8"/>
      </svg>
    </div>
    <h1 id="title">{safe_title}</h1>
    <p id="message" class="{msg_class}">{safe_message}</p>
    <div class="actions">
      <button id="open-app-btn" type="button">{btn_label}</button>
      <p id="close-hint" class="hint">Returning automatically to the desktop app.</p>
    </div>
  </div>
  <script>
    (async function () {{
      var titleEl = document.getElementById("title");
      var msgEl = document.getElementById("message");
      var btnEl = document.getElementById("open-app-btn");
      var hintEl = document.getElementById("close-hint");
      var serverCaptured = {captured_flag};

      btnEl.addEventListener("click", async function () {{
        try {{
          await fetch("/api/auth/focus-window", {{ method: "POST" }});
        }} catch (_e) {{}}
        try {{
          window.close();
        }} catch (_e) {{}}
        hintEl.textContent = "You can close this tab now.";
      }});

      var rawHash = (window.location.hash || "").replace(/^#/, "");
      var hashParams = new URLSearchParams(rawHash);
      var accessToken = hashParams.get("access_token") || "";
      var refreshToken = hashParams.get("refresh_token") || "";
      var tokenType = hashParams.get("token_type") || "";
      var hashErr = hashParams.get("error") || "";
      var hashErrDesc = hashParams.get("error_description") || "";

      if (!serverCaptured && (accessToken || hashErr || hashErrDesc)) {{
        try {{
          await fetch("/api/auth/oauth-complete", {{
            method: "POST",
            headers: {{ "Content-Type": "application/json" }},
            body: JSON.stringify({{
              access_token: accessToken,
              refresh_token: refreshToken,
              token_type: tokenType,
              error: hashErr,
              error_description: hashErrDesc
            }})
          }});
        }} catch (_e) {{}}

        if (hashErr || hashErrDesc) {{
          titleEl.textContent = "Sign-in could not be completed";
          msgEl.textContent = hashErrDesc || hashErr;
          msgEl.classList.add("error");
          btnEl.textContent = "Return to ProxShare";
          hintEl.textContent = "You can close this tab now.";
          return;
        }}

        titleEl.textContent = "You're signed in to ProxShare";
        msgEl.textContent = "Your session has been handed off to the desktop app.";
      }}

      if (serverCaptured && !msgEl.classList.contains("error")) {{
        try {{
          await fetch("/api/auth/focus-window", {{ method: "POST" }});
        }} catch (_e) {{}}
        hintEl.textContent = "You can close this tab now.";
      }}
    }})();
  </script>
</body>
</html>
"""


class AnnouncePeerBody(BaseModel):
    peer_id: str
    device_name: str
    device_type: str = "desktop"
    device_fingerprint: str = ""
    ip: str = "127.0.0.1"
    port: int = 8765


def _cleanup_file(path: Optional[str]) -> None:
    if path and os.path.exists(path):
        try:
            os.remove(path)
        except OSError:
            pass


def _iter_file_chunks(path: str, chunk_size: int = CHUNK_SIZE_BYTES):
    with open(path, "rb") as f:
        while True:
            chunk = f.read(chunk_size)
            if not chunk:
                break
            yield chunk


def _sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(CHUNK_SIZE_BYTES)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _require_local(request: Request) -> None:
    host = request.client.host if request.client else ""
    if host not in ("127.0.0.1", "::1", "localhost", "testclient"):
        raise HTTPException(status_code=403, detail="Local access only")


def create_api_app(
    config,
    relay_client,
    fs_engine: FileSystemEngine,
    session_manager: SessionManager,
    capabilities: Dict,
    discovery=None,
    port: Optional[int] = None,
):
    api_app = FastAPI(title=f"{APP_NAME} Desktop Backend", version="2.0.0")
    effective_port = port or config.local_port

    api_app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    state = {
        "transfers": [],
        "p2p_sockets": set(),
        "oauth_pending": None,
        "local_send_transfers": {},
        "local_receive_transfers": {},
        "local_signaling_rooms": {},
    }

    async def notify_peer_ws(event: Dict) -> None:
        dead = []
        for ws in list(state["p2p_sockets"]):
            try:
                await ws.send_json(event)
            except Exception:
                dead.append(ws)
        for ws in dead:
            state["p2p_sockets"].discard(ws)

    async def send_remote_rpc(action: str, payload: Dict, timeout: float = 30.0):
        conn = session_manager.get_remote_connection()
        if not conn:
            raise HTTPException(status_code=403, detail="No active paired session")

        if conn.get("transport") == "relay":
            try:
                return await relay_client.send_rpc(
                    conn["peer_id"],
                    action,
                    payload,
                    timeout=timeout,
                    session_token=conn["session_token"],
                )
            except HiddenFileError as exc:
                raise HTTPException(status_code=403, detail=str(exc))
            except Exception as exc:
                raise HTTPException(status_code=502, detail=str(exc))

        url = f"http://{conn['ip']}:{conn['port']}/api/p2p/rpc"
        headers = {
            "X-Peer-Id": config.peer_id,
            "X-Session-Token": conn["session_token"],
        }
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                resp = await client.post(url, json={"action": action, "payload": payload}, headers=headers)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Peer unreachable: {exc}")

        if resp.status_code >= 400:
            detail = "Remote peer error"
            try:
                body = resp.json()
                if isinstance(body, dict) and body.get("detail"):
                    detail = str(body["detail"])
            except Exception:
                pass
            raise HTTPException(status_code=resp.status_code, detail=detail)

        return resp.json().get("data")

    async def exec_side(side: str, action: str, payload: Dict, timeout: float = 30.0):
        if side == "remote":
            return await send_remote_rpc(action, payload, timeout=timeout)
        try:
            return await asyncio.to_thread(relay_client.execute_local, action, payload)
        except HiddenFileError as exc:
            raise HTTPException(status_code=403, detail=str(exc))
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc))
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @api_app.get("/api/status")
    async def api_status():
        return {
            "status": "running",
            "app_name": APP_NAME,
            "peer_id": config.peer_id,
            "device_name": capabilities["device_name"],
            "device_type": capabilities["device_type"],
            "device_fingerprint": capabilities["device_fingerprint"],
            "primary_ip": capabilities["primary_ip"],
            "default_receive_dir": fs_engine.default_receive_dir,
            "zip_threshold_bytes": get_zip_threshold_bytes(config),
            "local_signaling": _local_signaling_enabled(),
            "local_port": effective_port,
            "relay_connected": relay_client.connected,
            "online_peers": relay_client.online_peers,
            "session": session_manager.get_state(include_pin=False),
        }

    @api_app.get("/api/system/capabilities")
    async def system_capabilities(request: Request):
        _require_local(request)
        return {
            **capabilities,
            "zip_threshold_bytes": get_zip_threshold_bytes(config),
            "local_signaling": _local_signaling_enabled(),
        }

    @api_app.get("/api/peers/nearby")
    async def peers_nearby(request: Request):
        _require_local(request)
        if discovery is None:
            return []
        return discovery.get_nearby_peers()

    @api_app.post("/api/peers/announce")
    async def peers_announce(request: Request, body: AnnouncePeerBody):
        _require_local(request)
        if discovery is not None:
            discovery.register_peer(body.model_dump())
        return {"ok": True}

    @api_app.get("/relay/status")
    async def relay_status():
        return {
            "connected": relay_client.connected,
            "latency": relay_client.latency_ms,
            "lastHeartbeat": int(relay_client.last_heartbeat * 1000),
        }

    @api_app.get("/relay/peers")
    async def relay_peers():
        return [
            {
                "id": peer,
                "name": peer,
                "status": "online",
                "address": config.relay_url,
            }
            for peer in relay_client.online_peers
        ]

    @api_app.get("/api/p2p/info")
    async def p2p_info():
        return {
            "app_name": APP_NAME,
            "peer_id": config.peer_id,
            "device_name": capabilities["device_name"],
            "device_type": capabilities["device_type"],
            "device_fingerprint": capabilities["device_fingerprint"],
            "port": effective_port,
            "session_locked": session_manager.active,
        }

    @api_app.post("/api/p2p/pair")
    async def p2p_pair(request: Request, body: P2PPairBody):
        client_ip = body.ip or (request.client.host if request.client else "127.0.0.1")
        try:
            result = session_manager.pair_as_host(
                requester_peer_id=body.peer_id,
                requester_name=body.device_name or body.peer_id,
                requester_device_type=body.device_type,
                requester_ip=client_ip,
                requester_port=body.port,
                pin=body.pin,
                requester_fingerprint=body.device_fingerprint,
                transport="direct",
            )
            return result
        except (SessionLockedError, PairingAuthError) as exc:
            raise HTTPException(status_code=403, detail=str(exc))

    @api_app.post("/api/p2p/rpc")
    async def p2p_rpc(request: Request, body: P2PRpcBody):
        peer_id = request.headers.get("X-Peer-Id", "")
        token = request.headers.get("X-Session-Token", "")
        try:
            session_manager.authorize_peer_request(peer_id, token)
        except (SessionLockedError, SessionAuthError) as exc:
            raise HTTPException(status_code=403, detail=str(exc))

        try:
            data = await asyncio.to_thread(relay_client.execute_local, body.action, body.payload)
            return {"ok": True, "data": data}
        except HiddenFileError as exc:
            raise HTTPException(status_code=403, detail=str(exc))
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc))
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc))

    @api_app.post("/api/p2p/disconnect")
    async def p2p_disconnect(request: Request):
        peer_id = request.headers.get("X-Peer-Id", "")
        token = request.headers.get("X-Session-Token", "")
        try:
            session_manager.authorize_peer_request(peer_id, token)
        except (SessionLockedError, SessionAuthError) as exc:
            raise HTTPException(status_code=403, detail=str(exc))
        session_manager.disconnect()
        await notify_peer_ws({"type": "disconnected"})
        return {"disconnected": True}

    @api_app.websocket("/api/p2p/ws")
    async def p2p_ws(websocket: WebSocket, peer_id: str = Query(default=""), token: str = Query(default="")):
        try:
            session_manager.authorize_peer_request(peer_id, token)
        except (SessionLockedError, SessionAuthError):
            await websocket.close(code=1008)
            return
        await websocket.accept()
        state["p2p_sockets"].add(websocket)
        try:
            while True:
                msg = await websocket.receive_json()
                if msg.get("type") == "ping":
                    await websocket.send_json({"type": "pong", "ts": int(time.time() * 1000)})
        except Exception:
            pass
        finally:
            state["p2p_sockets"].discard(websocket)

    @api_app.get("/api/session")
    async def get_session(request: Request):
        _require_local(request)
        return {
            **session_manager.get_state(include_pin=True),
            "trusted_devices": session_manager.list_trusted_devices(),
        }

    @api_app.post("/api/session/pin/regenerate")
    async def regenerate_pin(request: Request):
        _require_local(request)
        return {"pairing_pin": session_manager.regenerate_pin()}

    @api_app.post("/api/session/pair")
    async def pair_session(request: Request, body: PairRequestBody):
        _require_local(request)
        if session_manager.active:
            raise HTTPException(status_code=403, detail="Session locked to 2 authenticated peers")

        if body.transport == "relay" and body.peer_id:
            try:
                result = await relay_client.send_rpc(
                    body.peer_id,
                    "pair_request",
                    {
                        "device_name": capabilities["device_name"],
                        "device_type": capabilities["device_type"],
                        "device_fingerprint": capabilities["device_fingerprint"],
                        "ip": capabilities["primary_ip"],
                        "port": effective_port,
                        "pin": body.pin,
                    },
                    timeout=15.0,
                )
            except HiddenFileError as exc:
                raise HTTPException(status_code=403, detail=str(exc))
            except Exception as exc:
                raise HTTPException(status_code=502, detail=str(exc))

            host = result.get("host", {})
            return session_manager.activate_guest_session(
                host_peer_id=host.get("peer_id", body.peer_id),
                host_name=host.get("device_name", body.peer_id),
                host_device_type=host.get("device_type", "desktop"),
                host_ip="relay",
                host_port=0,
                session_id=result["session_id"],
                session_token=result["session_token"],
                host_fingerprint=host.get("device_fingerprint", ""),
                transport="relay",
            )

        target_ip = body.ip.strip()
        if not target_ip:
            raise HTTPException(status_code=400, detail="Peer IP address is required")
        target_port = int(body.port) if body.port else 8765
        url = f"http://{target_ip}:{target_port}/api/p2p/pair"
        payload = {
            "peer_id": config.peer_id,
            "device_name": capabilities["device_name"],
            "device_type": capabilities["device_type"],
            "device_fingerprint": capabilities["device_fingerprint"],
            "ip": capabilities["primary_ip"],
            "port": effective_port,
            "pin": body.pin.strip(),
        }

        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(url, json=payload)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Could not reach {target_ip}:{target_port}: {exc}")

        if resp.status_code >= 400:
            detail = "Pairing failed"
            try:
                err_body = resp.json()
                if isinstance(err_body, dict) and err_body.get("detail"):
                    detail = str(err_body["detail"])
            except Exception:
                pass
            raise HTTPException(status_code=resp.status_code, detail=detail)

        result = resp.json()
        host = result.get("host", {})
        return session_manager.activate_guest_session(
            host_peer_id=host.get("peer_id", target_ip),
            host_name=host.get("device_name", target_ip),
            host_device_type=host.get("device_type", "desktop"),
            host_ip=target_ip,
            host_port=target_port,
            session_id=result["session_id"],
            session_token=result["session_token"],
            host_fingerprint=host.get("device_fingerprint", ""),
            transport="direct",
        )

    @api_app.post("/api/session/disconnect")
    async def disconnect_session(request: Request):
        _require_local(request)
        conn = session_manager.get_remote_connection()
        session_manager.disconnect()
        if conn:
            try:
                if conn.get("transport") == "relay":
                    await relay_client.send_rpc(
                        conn["peer_id"],
                        "disconnect",
                        {},
                        timeout=4.0,
                        session_token=conn["session_token"],
                    )
                else:
                    async with httpx.AsyncClient(timeout=4.0) as client:
                        await client.post(
                            f"http://{conn['ip']}:{conn['port']}/api/p2p/disconnect",
                            headers={
                                "X-Peer-Id": config.peer_id,
                                "X-Session-Token": conn["session_token"],
                            },
                        )
            except Exception:
                pass
        await notify_peer_ws({"type": "disconnected"})
        return session_manager.get_state(include_pin=True)

    @api_app.get("/api/settings/receive-dir")
    async def get_receive_dir(request: Request):
        _require_local(request)
        return {"path": fs_engine.default_receive_dir}

    @api_app.post("/api/settings/receive-dir")
    async def set_receive_dir(request: Request, body: ReceiveDirBody):
        _require_local(request)
        try:
            updated = fs_engine.set_default_receive_dir(body.path)
            config.update({"default_dir": updated})
            try:
                if config.config_path is not None:
                    config.save()
            except Exception:
                pass
            return {"path": updated}
        except HiddenFileError as exc:
            raise HTTPException(status_code=403, detail=str(exc))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @api_app.get("/api/settings/trusted")
    async def list_trusted(request: Request):
        _require_local(request)
        return session_manager.list_trusted_devices()

    @api_app.post("/api/settings/trusted")
    async def add_trusted(request: Request, body: TrustedDeviceBody):
        _require_local(request)
        session_manager.add_trusted_device(body.model_dump())
        return session_manager.list_trusted_devices()

    @api_app.delete("/api/settings/trusted/{fingerprint}")
    async def delete_trusted(request: Request, fingerprint: str):
        _require_local(request)
        session_manager.remove_trusted_device(fingerprint)
        return session_manager.list_trusted_devices()

    @api_app.get("/api/fs/roots")
    async def fs_roots(request: Request, side: str = "local"):
        _require_local(request)
        return await exec_side(side, "list_roots", {})

    @api_app.get("/api/fs/list")
    async def fs_list(request: Request, side: str = "local", path: str = ""):
        _require_local(request)
        return await exec_side(side, "list_dir", {"path": path})

    @api_app.post("/api/fs/mkdir")
    async def fs_mkdir(request: Request, body: MkdirBody):
        _require_local(request)
        return await exec_side(body.side, "mkdir", {"parent_dir": body.parent_path, "folder_name": body.name})

    @api_app.post("/api/fs/rename")
    async def fs_rename(request: Request, body: RenameBody):
        _require_local(request)
        return await exec_side(body.side, "rename", {"old_path": body.old_path, "new_name": body.new_name})

    @api_app.delete("/api/fs/item")
    async def fs_delete(request: Request, side: str = "local", path: str = Query(...)):
        _require_local(request)
        return await exec_side(side, "delete", {"path": path})

    @api_app.get("/api/thumbnail")
    async def api_thumbnail(
        request: Request,
        side: str = "local",
        path: str = "",
        item_id: str = "",
        max_size: int = 240,
        mode: str = "cover",
        aspect: str = "square",
    ):
        _require_local(request)
        resolved_side = side
        resolved_path = path
        if item_id and not resolved_path:
            resolved_side, resolved_path = decode_id(item_id)
        if not resolved_path:
            raise HTTPException(status_code=400, detail="Missing path")
        data = await exec_side(
            resolved_side,
            "thumbnail",
            {
                "file_path": resolved_path,
                "max_size": max_size,
                "mode": mode,
                "aspect": aspect,
            },
            timeout=20.0,
        )
        raw = base64.b64decode(data["content_b64"])
        mime = data.get("mime", "image/png")
        headers = {
            "Cache-Control": "private, max-age=120",
            "X-Content-Type-Options": "nosniff",
        }
        if mime == "image/svg+xml":
            headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'"
        if data.get("width"):
            headers["X-Media-Width"] = str(data["width"])
        if data.get("height"):
            headers["X-Media-Height"] = str(data["height"])
        return Response(content=raw, media_type=mime, headers=headers)

    @api_app.get("/api/preview")
    async def api_preview(
        request: Request,
        side: str = "local",
        path: str = "",
    ):
        _require_local(request)
        if not path:
            raise HTTPException(status_code=400, detail="Missing path")
        data = await exec_side(side, "media_preview", {"file_path": path}, timeout=60.0)
        raw = base64.b64decode(data["content_b64"])
        mime = data.get("mime", "application/octet-stream")
        headers = {
            "Cache-Control": "private, max-age=60",
            "X-Content-Type-Options": "nosniff",
        }
        if mime == "image/svg+xml":
            headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'"
        if data.get("width"):
            headers["X-Media-Width"] = str(data["width"])
        if data.get("height"):
            headers["X-Media-Height"] = str(data["height"])
        return Response(content=raw, media_type=mime, headers=headers)

    @api_app.post("/api/p2p/stream/upload")
    async def p2p_stream_upload(request: Request):
        peer_id = request.headers.get("X-Peer-Id", "")
        token = request.headers.get("X-Session-Token", "")
        try:
            session_manager.authorize_peer_request(peer_id, token)
        except (SessionLockedError, SessionAuthError) as exc:
            raise HTTPException(status_code=403, detail=str(exc))

        raw_target_dir = unquote(request.headers.get("X-Target-Dir", "")).strip()
        raw_filename = unquote(request.headers.get("X-Filename", "")).strip()
        auto_extract = request.headers.get("X-Auto-Extract", "false").lower() == "true"

        if not raw_filename or raw_filename.startswith("."):
            raise HTTPException(status_code=403 if raw_filename.startswith(".") else 400, detail="Invalid or hidden filename")
        clean_name = os.path.basename(raw_filename.replace("\\", "/"))
        if not clean_name or clean_name.startswith("."):
            raise HTTPException(status_code=403, detail="Access to hidden or dot filename is forbidden")

        try:
            dest_dir = assert_not_hidden_or_dot(raw_target_dir or fs_engine.default_receive_dir)
        except HiddenFileError as exc:
            raise HTTPException(status_code=403, detail=str(exc))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

        os.makedirs(dest_dir, exist_ok=True)
        fd, tmp_path = tempfile.mkstemp(prefix="proxshare_in_", suffix=".part")
        os.close(fd)
        received = 0
        try:
            with open(tmp_path, "wb") as out:
                async for chunk in request.stream():
                    if chunk:
                        out.write(chunk)
                        received += len(chunk)

            if auto_extract and clean_name.lower().endswith(".zip"):
                extracted = await asyncio.to_thread(safe_extract_zip, tmp_path, str(dest_dir))
                return {
                    "saved": extracted[0] if len(extracted) == 1 else str(dest_dir),
                    "filename": os.path.basename(extracted[0]) if len(extracted) == 1 else clean_name,
                    "size": received,
                    "extracted_files": extracted,
                    "auto_extracted": True,
                }

            final_path = dest_dir / clean_name
            try:
                assert_not_hidden_or_dot(final_path)
            except HiddenFileError as exc:
                raise HTTPException(status_code=403, detail=str(exc))
            await asyncio.to_thread(shutil.move, tmp_path, str(final_path))
            tmp_path = None
            return {
                "saved": str(final_path),
                "filename": clean_name,
                "size": received,
                "extracted_files": [],
                "auto_extracted": False,
            }
        except HiddenFileError as exc:
            raise HTTPException(status_code=403, detail=str(exc))
        finally:
            _cleanup_file(tmp_path)

    @api_app.get("/api/p2p/stream/download")
    async def p2p_stream_download(
        request: Request,
        path: str = Query(...),
        auto_zip: bool = False,
    ):
        peer_id = request.headers.get("X-Peer-Id", "")
        token = request.headers.get("X-Session-Token", "")
        try:
            session_manager.authorize_peer_request(peer_id, token)
        except (SessionLockedError, SessionAuthError) as exc:
            raise HTTPException(status_code=403, detail=str(exc))

        try:
            target = assert_not_hidden_or_dot(path)
        except HiddenFileError as exc:
            raise HTTPException(status_code=403, detail=str(exc))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

        if not target.exists():
            raise HTTPException(status_code=404, detail="Path not found")

        threshold = get_zip_threshold_bytes(config)
        should_zip = target.is_dir() or (auto_zip and target.stat().st_size > threshold)

        if should_zip:
            fd, tmp_zip = tempfile.mkstemp(prefix="proxshare_out_", suffix=".zip")
            os.close(fd)
            try:
                meta = await asyncio.to_thread(create_bundle_zip, [str(target)], tmp_zip, target.is_dir())
            except HiddenFileError as exc:
                _cleanup_file(tmp_zip)
                raise HTTPException(status_code=403, detail=str(exc))
            except Exception as exc:
                _cleanup_file(tmp_zip)
                raise HTTPException(status_code=500, detail=str(exc))

            archive_label = f"{target.name}.zip"
            headers = {
                "X-ProxShare-Packaged": "zip",
                "X-Filename": quote(target.name),
                "X-Archive-Name": quote(archive_label),
                "X-Original-Size": str(meta["original_size"]),
                "X-Compressed-Size": str(meta["compressed_size"]),
                "X-Ratio-Saved": str(meta["ratio_saved"]),
                "X-File-Count": str(meta["file_count"]),
                "X-Compression-Mode": meta["compression_mode"],
                "Content-Length": str(meta["compressed_size"]),
            }
            return StreamingResponse(
                _iter_file_chunks(tmp_zip),
                media_type="application/zip",
                headers=headers,
                background=BackgroundTask(_cleanup_file, tmp_zip),
            )

        file_size = target.stat().st_size
        headers = {
            "X-ProxShare-Packaged": "raw",
            "X-Filename": quote(target.name),
            "X-Original-Size": str(file_size),
            "X-Compressed-Size": str(file_size),
            "X-Ratio-Saved": "0",
            "X-File-Count": "1",
            "X-Compression-Mode": "none",
            "Content-Length": str(file_size),
        }
        return StreamingResponse(
            _iter_file_chunks(str(target)),
            media_type="application/octet-stream",
            headers=headers,
        )

    @api_app.post("/api/p2p/stream/bundle")
    async def p2p_stream_bundle(request: Request, body: P2PBundleBody):
        peer_id = request.headers.get("X-Peer-Id", "")
        token = request.headers.get("X-Session-Token", "")
        try:
            session_manager.authorize_peer_request(peer_id, token)
        except (SessionLockedError, SessionAuthError) as exc:
            raise HTTPException(status_code=403, detail=str(exc))

        if not body.paths:
            raise HTTPException(status_code=400, detail="No paths specified")

        try:
            archive_name = sanitize_archive_name(body.archive_name or default_archive_name())
        except HiddenFileError as exc:
            raise HTTPException(status_code=403, detail=str(exc))

        fd, tmp_zip = tempfile.mkstemp(prefix="proxshare_bundle_", suffix=".zip")
        os.close(fd)
        try:
            meta = await asyncio.to_thread(create_bundle_zip, body.paths, tmp_zip, True)
        except HiddenFileError as exc:
            _cleanup_file(tmp_zip)
            raise HTTPException(status_code=403, detail=str(exc))
        except FileNotFoundError as exc:
            _cleanup_file(tmp_zip)
            raise HTTPException(status_code=404, detail=str(exc))
        except Exception as exc:
            _cleanup_file(tmp_zip)
            raise HTTPException(status_code=500, detail=str(exc))

        headers = {
            "X-ProxShare-Packaged": "zip",
            "X-Archive-Name": quote(archive_name),
            "X-Original-Size": str(meta["original_size"]),
            "X-Compressed-Size": str(meta["compressed_size"]),
            "X-Ratio-Saved": str(meta["ratio_saved"]),
            "X-File-Count": str(meta["file_count"]),
            "X-Compression-Mode": meta["compression_mode"],
            "Content-Length": str(meta["compressed_size"]),
        }
        return StreamingResponse(
            _iter_file_chunks(tmp_zip),
            media_type="application/zip",
            headers=headers,
            background=BackgroundTask(_cleanup_file, tmp_zip),
        )

    def _new_transfer_record(
        name: str,
        path: str,
        direction: str,
        from_name: str,
        to_name: str,
        size: int,
        target_dir: str,
        mode: str,
        file_count: int = 1,
        archive_name: str = "",
        auto_extracted: bool = False,
    ) -> Dict:
        entry = {
            "id": str(uuid.uuid4()),
            "file": {
                "id": encode_id("local" if direction == "push" else "remote", path),
                "name": name,
                "path": path,
                "type": "file",
                "size": size,
                "modifiedAt": int(time.time() * 1000),
            },
            "from": from_name,
            "to": to_name,
            "direction": direction,
            "status": "transferring",
            "stage": "transferring",
            "progress": 0,
            "speedMBps": 0.0,
            "mode": mode,
            "originalSize": size,
            "compressedSize": size,
            "ratioSaved": 0.0,
            "archiveName": archive_name,
            "autoExtracted": auto_extracted,
            "fileCount": file_count,
            "compressionMode": "none",
            "targetDir": target_dir,
        }
        state["transfers"].insert(0, entry)
        return entry

    async def _stream_upload_to_peer(
        conn: Dict,
        local_file: str,
        target_dir: str,
        filename: str,
        auto_extract: bool,
        entry: Dict,
    ) -> Dict:
        total = os.path.getsize(local_file)
        started = time.monotonic()
        sent = 0

        async def body_gen():
            nonlocal sent
            with open(local_file, "rb") as src:
                while True:
                    chunk = await asyncio.to_thread(src.read, CHUNK_SIZE_BYTES)
                    if not chunk:
                        break
                    sent += len(chunk)
                    elapsed = max(time.monotonic() - started, 0.001)
                    entry["speedMBps"] = round((sent / elapsed) / (1024 * 1024), 2)
                    entry["progress"] = min(99, int((sent / total) * 100)) if total > 0 else 99
                    yield chunk

        headers = {
            "X-Peer-Id": config.peer_id,
            "X-Session-Token": conn["session_token"],
            "X-Target-Dir": quote(target_dir),
            "X-Filename": quote(filename),
            "X-Auto-Extract": "true" if auto_extract else "false",
            "Content-Type": "application/octet-stream",
        }
        url = f"http://{conn['ip']}:{conn['port']}/api/p2p/stream/upload"
        async with httpx.AsyncClient(timeout=300.0) as client:
            resp = await client.post(url, content=body_gen(), headers=headers)
        if resp.status_code >= 400:
            detail = "Upload failed"
            try:
                body = resp.json()
                if isinstance(body, dict) and body.get("detail"):
                    detail = str(body["detail"])
            except Exception:
                pass
            raise HTTPException(status_code=resp.status_code, detail=detail)
        return resp.json()

    @api_app.post("/api/transfers/push")
    async def transfers_push(request: Request, body: TransferPushBody):
        _require_local(request)
        conn = session_manager.get_remote_connection()
        if not conn:
            raise HTTPException(status_code=403, detail="No active paired session")
        if not body.paths:
            raise HTTPException(status_code=400, detail="No files selected")

        dest_dir = body.target_dir.strip()
        threshold = get_zip_threshold_bytes(config)
        created = []

        if body.mode == "zip":
            try:
                archive_name = sanitize_archive_name(body.archive_name or default_archive_name())
            except HiddenFileError as exc:
                raise HTTPException(status_code=403, detail=str(exc))

            entry = _new_transfer_record(
                name=archive_name,
                path=body.paths[0],
                direction="push",
                from_name=capabilities["device_name"],
                to_name=conn["device_name"],
                size=0,
                target_dir=dest_dir,
                mode="zip",
                file_count=len(body.paths),
                archive_name=archive_name,
                auto_extracted=body.auto_extract,
            )
            entry["stage"] = "compressing"
            fd, tmp_zip = tempfile.mkstemp(prefix="proxshare_push_", suffix=".zip")
            os.close(fd)
            try:
                meta = await asyncio.to_thread(create_bundle_zip, body.paths, tmp_zip, True)
                entry["originalSize"] = meta["original_size"]
                entry["compressedSize"] = meta["compressed_size"]
                entry["ratioSaved"] = meta["ratio_saved"]
                entry["fileCount"] = meta["file_count"]
                entry["compressionMode"] = meta["compression_mode"]
                entry["file"]["size"] = meta["original_size"]
                entry["stage"] = "transferring"

                saved = await _stream_upload_to_peer(
                    conn,
                    tmp_zip,
                    dest_dir,
                    archive_name,
                    body.auto_extract,
                    entry,
                )
                if body.auto_extract:
                    entry["stage"] = "extracting"
                entry["progress"] = 100
                entry["status"] = "completed"
                entry["stage"] = "completed"
                entry["targetDir"] = os.path.dirname(saved.get("saved", "")) if saved and not body.auto_extract else dest_dir
                created.append(entry)
            except HiddenFileError as exc:
                entry["status"] = "failed"
                entry["stage"] = "failed"
                raise HTTPException(status_code=403, detail=str(exc))
            except HTTPException:
                entry["status"] = "failed"
                entry["stage"] = "failed"
                raise
            except Exception as exc:
                entry["status"] = "failed"
                entry["stage"] = "failed"
                raise HTTPException(status_code=502, detail=str(exc))
            finally:
                _cleanup_file(tmp_zip)
            return created

        for file_path in body.paths:
            try:
                target = assert_not_hidden_or_dot(file_path)
            except HiddenFileError as exc:
                raise HTTPException(status_code=403, detail=str(exc))
            if not target.exists():
                raise HTTPException(status_code=404, detail=f"Path not found: {target}")

            is_dir = target.is_dir()
            raw_size = 0 if is_dir else target.stat().st_size
            auto_zip = is_dir or raw_size > threshold
            mode_label = "auto_zip" if auto_zip else "individual"

            entry = _new_transfer_record(
                name=target.name,
                path=str(target),
                direction="push",
                from_name=capabilities["device_name"],
                to_name=conn["device_name"],
                size=raw_size,
                target_dir=dest_dir,
                mode=mode_label,
                file_count=1,
                archive_name=f"{target.name}.zip" if auto_zip else "",
                auto_extracted=auto_zip,
            )

            tmp_zip = None
            try:
                if auto_zip:
                    entry["stage"] = "compressing"
                    fd, tmp_zip = tempfile.mkstemp(prefix="proxshare_auto_", suffix=".zip")
                    os.close(fd)
                    meta = await asyncio.to_thread(create_bundle_zip, [str(target)], tmp_zip, is_dir)
                    entry["originalSize"] = meta["original_size"]
                    entry["compressedSize"] = meta["compressed_size"]
                    entry["ratioSaved"] = meta["ratio_saved"]
                    entry["fileCount"] = meta["file_count"]
                    entry["compressionMode"] = meta["compression_mode"]
                    entry["file"]["size"] = meta["original_size"]
                    entry["stage"] = "transferring"
                    saved = await _stream_upload_to_peer(
                        conn,
                        tmp_zip,
                        dest_dir,
                        f"{target.name}.zip",
                        True,
                        entry,
                    )
                    entry["stage"] = "extracting"
                else:
                    entry["stage"] = "transferring"
                    saved = await _stream_upload_to_peer(
                        conn,
                        str(target),
                        dest_dir,
                        target.name,
                        False,
                        entry,
                    )
                entry["progress"] = 100
                entry["status"] = "completed"
                entry["stage"] = "completed"
                entry["targetDir"] = os.path.dirname(saved.get("saved", "")) if saved else dest_dir
                created.append(entry)
            except HiddenFileError as exc:
                entry["status"] = "failed"
                entry["stage"] = "failed"
                raise HTTPException(status_code=403, detail=str(exc))
            except HTTPException:
                entry["status"] = "failed"
                entry["stage"] = "failed"
                raise
            except Exception as exc:
                entry["status"] = "failed"
                entry["stage"] = "failed"
                raise HTTPException(status_code=502, detail=str(exc))
            finally:
                _cleanup_file(tmp_zip)
        return created

    @api_app.post("/api/transfers/pull")
    async def transfers_pull(request: Request, body: TransferPullBody):
        _require_local(request)
        conn = session_manager.get_remote_connection()
        if not conn:
            raise HTTPException(status_code=403, detail="No active paired session")
        if not body.paths:
            raise HTTPException(status_code=400, detail="No files selected")

        dest_raw = body.target_dir.strip() or fs_engine.default_receive_dir
        try:
            dest_dir = assert_not_hidden_or_dot(dest_raw)
        except HiddenFileError as exc:
            raise HTTPException(status_code=403, detail=str(exc))
        os.makedirs(dest_dir, exist_ok=True)

        headers = {
            "X-Peer-Id": config.peer_id,
            "X-Session-Token": conn["session_token"],
        }
        created = []

        if body.mode == "zip":
            try:
                archive_name = sanitize_archive_name(body.archive_name or default_archive_name())
            except HiddenFileError as exc:
                raise HTTPException(status_code=403, detail=str(exc))

            entry = _new_transfer_record(
                name=archive_name,
                path=body.paths[0],
                direction="pull",
                from_name=conn["device_name"],
                to_name=capabilities["device_name"],
                size=0,
                target_dir=str(dest_dir),
                mode="zip",
                file_count=len(body.paths),
                archive_name=archive_name,
                auto_extracted=body.auto_extract,
            )
            entry["stage"] = "compressing"
            fd, tmp_zip = tempfile.mkstemp(prefix="proxshare_pull_", suffix=".zip")
            os.close(fd)
            try:
                url = f"http://{conn['ip']}:{conn['port']}/api/p2p/stream/bundle"
                async with httpx.AsyncClient(timeout=300.0) as client:
                    async with client.stream(
                        "POST",
                        url,
                        json={"paths": body.paths, "archive_name": archive_name},
                        headers=headers,
                    ) as resp:
                        if resp.status_code >= 400:
                            raw_err = await resp.aread()
                            detail = "Bundle pull failed"
                            try:
                                parsed = json.loads(raw_err.decode("utf-8"))
                                if isinstance(parsed, dict) and parsed.get("detail"):
                                    detail = str(parsed["detail"])
                            except Exception:
                                pass
                            raise HTTPException(status_code=resp.status_code, detail=detail)

                        entry["originalSize"] = int(resp.headers.get("X-Original-Size", "0") or 0)
                        entry["compressedSize"] = int(resp.headers.get("X-Compressed-Size", "0") or 0)
                        entry["ratioSaved"] = float(resp.headers.get("X-Ratio-Saved", "0") or 0)
                        entry["fileCount"] = int(resp.headers.get("X-File-Count", str(len(body.paths))) or len(body.paths))
                        entry["compressionMode"] = resp.headers.get("X-Compression-Mode", "mixed")
                        entry["file"]["size"] = entry["originalSize"]
                        entry["stage"] = "transferring"
                        total = entry["compressedSize"] or int(resp.headers.get("Content-Length", "0") or 0)
                        received = 0
                        started = time.monotonic()
                        with open(tmp_zip, "wb") as out:
                            async for chunk in resp.aiter_bytes(CHUNK_SIZE_BYTES):
                                if chunk:
                                    out.write(chunk)
                                    received += len(chunk)
                                    elapsed = max(time.monotonic() - started, 0.001)
                                    entry["speedMBps"] = round((received / elapsed) / (1024 * 1024), 2)
                                    entry["progress"] = min(99, int((received / total) * 100)) if total > 0 else 99

                if body.auto_extract:
                    entry["stage"] = "extracting"
                    await asyncio.to_thread(safe_extract_zip, tmp_zip, str(dest_dir))
                else:
                    final_path = dest_dir / archive_name
                    assert_not_hidden_or_dot(final_path)
                    await asyncio.to_thread(shutil.move, tmp_zip, str(final_path))
                    tmp_zip = None

                entry["progress"] = 100
                entry["status"] = "completed"
                entry["stage"] = "completed"
                created.append(entry)
            except HTTPException:
                entry["status"] = "failed"
                entry["stage"] = "failed"
                raise
            except Exception as exc:
                entry["status"] = "failed"
                entry["stage"] = "failed"
                raise HTTPException(status_code=502, detail=str(exc))
            finally:
                _cleanup_file(tmp_zip)
            return created

        for remote_path in body.paths:
            entry = _new_transfer_record(
                name=os.path.basename(remote_path.replace("\\", "/")) or "file",
                path=remote_path,
                direction="pull",
                from_name=conn["device_name"],
                to_name=capabilities["device_name"],
                size=0,
                target_dir=str(dest_dir),
                mode="individual",
            )
            fd, tmp_part = tempfile.mkstemp(prefix="proxshare_pull_item_", suffix=".part")
            os.close(fd)
            try:
                url = f"http://{conn['ip']}:{conn['port']}/api/p2p/stream/download"
                async with httpx.AsyncClient(timeout=300.0) as client:
                    async with client.stream(
                        "GET",
                        url,
                        params={"path": remote_path, "auto_zip": "true"},
                        headers=headers,
                    ) as resp:
                        if resp.status_code >= 400:
                            raw_err = await resp.aread()
                            detail = "Pull failed"
                            try:
                                parsed = json.loads(raw_err.decode("utf-8"))
                                if isinstance(parsed, dict) and parsed.get("detail"):
                                    detail = str(parsed["detail"])
                            except Exception:
                                pass
                            raise HTTPException(status_code=resp.status_code, detail=detail)

                        packaged = resp.headers.get("X-ProxShare-Packaged", "raw")
                        filename = unquote(resp.headers.get("X-Filename", entry["file"]["name"]))
                        entry["file"]["name"] = filename
                        entry["originalSize"] = int(resp.headers.get("X-Original-Size", "0") or 0)
                        entry["compressedSize"] = int(resp.headers.get("X-Compressed-Size", "0") or 0)
                        entry["ratioSaved"] = float(resp.headers.get("X-Ratio-Saved", "0") or 0)
                        entry["fileCount"] = int(resp.headers.get("X-File-Count", "1") or 1)
                        entry["compressionMode"] = resp.headers.get("X-Compression-Mode", "none")
                        entry["file"]["size"] = entry["originalSize"]
                        if packaged == "zip":
                            entry["mode"] = "auto_zip"
                            entry["archiveName"] = unquote(resp.headers.get("X-Archive-Name", f"{filename}.zip"))
                            entry["autoExtracted"] = True

                        entry["stage"] = "transferring"
                        total = entry["compressedSize"] or int(resp.headers.get("Content-Length", "0") or 0)
                        received = 0
                        started = time.monotonic()
                        with open(tmp_part, "wb") as out:
                            async for chunk in resp.aiter_bytes(CHUNK_SIZE_BYTES):
                                if chunk:
                                    out.write(chunk)
                                    received += len(chunk)
                                    elapsed = max(time.monotonic() - started, 0.001)
                                    entry["speedMBps"] = round((received / elapsed) / (1024 * 1024), 2)
                                    entry["progress"] = min(99, int((received / total) * 100)) if total > 0 else 99

                if entry["mode"] == "auto_zip":
                    entry["stage"] = "extracting"
                    extracted = await asyncio.to_thread(safe_extract_zip, tmp_part, str(dest_dir))
                    if len(extracted) == 1:
                        entry["sha256"] = await asyncio.to_thread(_sha256_file, extracted[0])
                else:
                    if not filename or filename.startswith("."):
                        raise HTTPException(status_code=403, detail="Access to hidden or dot filename is forbidden")
                    final_path = dest_dir / os.path.basename(filename)
                    assert_not_hidden_or_dot(final_path)
                    await asyncio.to_thread(shutil.move, tmp_part, str(final_path))
                    tmp_part = None
                    entry["sha256"] = await asyncio.to_thread(_sha256_file, str(final_path))

                entry["progress"] = 100
                entry["status"] = "completed"
                entry["stage"] = "completed"
                created.append(entry)
            except HTTPException:
                entry["status"] = "failed"
                entry["stage"] = "failed"
                raise
            except Exception as exc:
                entry["status"] = "failed"
                entry["stage"] = "failed"
                raise HTTPException(status_code=502, detail=str(exc))
            finally:
                _cleanup_file(tmp_part)
        return created

    @api_app.get("/api/transfers")
    async def get_transfers(request: Request):
        _require_local(request)
        return state["transfers"][:50]

    @api_app.post("/api/transfers/{transfer_id}/cancel")
    async def cancel_transfer(request: Request, transfer_id: str):
        _require_local(request)
        for item in state["transfers"]:
            if item["id"] == transfer_id:
                item["status"] = "failed"
        return {"cancelled": transfer_id}

    @api_app.post("/api/transfers/clear")
    async def clear_transfers(request: Request):
        _require_local(request)
        state["transfers"].clear()
        return {"cleared": True}

    def _upsert_transfer_record(record: Dict) -> Dict:
        tid = record["id"]
        for existing in state["transfers"]:
            if existing["id"] == tid:
                existing.update(record)
                return existing
        state["transfers"].insert(0, record)
        return record

    def _cleanup_send_transfer(transfer_id: str) -> None:
        info = state["local_send_transfers"].pop(transfer_id, None)
        if not info:
            return
        for item in info.get("items", []):
            if item.get("is_temp"):
                _cleanup_file(item.get("source_path"))

    @api_app.post("/api/local/rpc")
    async def local_rpc(request: Request, body: LocalRpcBody):
        _require_local(request)
        action = (body.action or body.method or "").strip()
        if not action:
            raise HTTPException(status_code=400, detail="Missing RPC action")
        payload = body.payload if body.payload is not None else (body.params or {})
        try:
            data = await asyncio.to_thread(relay_client.execute_local, action, payload)
            return {"ok": True, "data": data}
        except HiddenFileError as exc:
            raise HTTPException(status_code=403, detail=str(exc))
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc))
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc))

    @api_app.post("/api/local/transfer/activity")
    async def local_transfer_activity(request: Request, body: LocalActivityBody):
        _require_local(request)
        tid = body.id.strip() or str(uuid.uuid4())
        entry = {
            "id": tid,
            "file": {
                "id": encode_id("local" if body.direction == "push" else "remote", body.path or body.name),
                "name": body.name,
                "path": body.path or body.name,
                "type": "file",
                "size": body.original_size,
                "modifiedAt": int(time.time() * 1000),
            },
            "from": body.from_name or capabilities["device_name"],
            "to": body.to_name or "Remote Peer",
            "direction": body.direction,
            "status": body.status,
            "stage": body.stage,
            "progress": max(0, min(100, int(body.progress))),
            "speedMBps": round(float(body.speed_mbps), 2),
            "mode": body.mode,
            "originalSize": int(body.original_size),
            "compressedSize": int(body.compressed_size),
            "ratioSaved": float(body.ratio_saved),
            "archiveName": body.archive_name,
            "autoExtracted": bool(body.auto_extracted),
            "fileCount": int(body.file_count),
            "compressionMode": body.compression_mode,
            "targetDir": body.target_dir,
        }
        if body.sha256:
            entry["sha256"] = body.sha256
        return _upsert_transfer_record(entry)

    @api_app.post("/api/local/transfer/prepare-send")
    async def local_transfer_prepare_send(request: Request, body: LocalPrepareSendBody):
        _require_local(request)
        if not body.paths:
            raise HTTPException(status_code=400, detail="No paths specified")

        transfer_id = str(uuid.uuid4())
        threshold = get_zip_threshold_bytes(config)
        prepared_items: List[Dict] = []

        try:
            if body.mode == "zip":
                archive_name = sanitize_archive_name(body.archive_name or default_archive_name())
                fd, tmp_zip = tempfile.mkstemp(prefix="proxshare_wrtc_send_", suffix=".zip")
                os.close(fd)
                try:
                    meta = await asyncio.to_thread(create_bundle_zip, body.paths, tmp_zip, True)
                    digest = await asyncio.to_thread(_sha256_file, tmp_zip)
                except Exception:
                    _cleanup_file(tmp_zip)
                    raise
                prepared_items.append(
                    {
                        "index": 0,
                        "name": archive_name,
                        "filename": archive_name,
                        "source_path": tmp_zip,
                        "is_temp": True,
                        "size": meta["compressed_size"],
                        "original_size": meta["original_size"],
                        "compressed_size": meta["compressed_size"],
                        "ratio_saved": meta["ratio_saved"],
                        "file_count": meta["file_count"],
                        "compression_mode": meta["compression_mode"],
                        "sha256": digest,
                        "packaged": "zip",
                        "mode": "zip",
                        "archive_name": archive_name,
                        "auto_extract": bool(body.auto_extract),
                        "origin_path": body.paths[0],
                    }
                )
            else:
                for idx, raw_path in enumerate(body.paths):
                    target = assert_not_hidden_or_dot(raw_path)
                    if not target.exists():
                        raise FileNotFoundError(f"Path not found: {target}")
                    is_dir = target.is_dir()
                    raw_size = 0 if is_dir else target.stat().st_size
                    should_auto_zip = is_dir or raw_size > threshold
                    if should_auto_zip:
                        fd, tmp_zip = tempfile.mkstemp(prefix="proxshare_wrtc_auto_", suffix=".zip")
                        os.close(fd)
                        try:
                            meta = await asyncio.to_thread(create_bundle_zip, [str(target)], tmp_zip, is_dir)
                            digest = await asyncio.to_thread(_sha256_file, tmp_zip)
                        except Exception:
                            _cleanup_file(tmp_zip)
                            raise
                        archive_name = f"{target.name}.zip"
                        prepared_items.append(
                            {
                                "index": idx,
                                "name": target.name,
                                "filename": archive_name,
                                "source_path": tmp_zip,
                                "is_temp": True,
                                "size": meta["compressed_size"],
                                "original_size": meta["original_size"],
                                "compressed_size": meta["compressed_size"],
                                "ratio_saved": meta["ratio_saved"],
                                "file_count": meta["file_count"],
                                "compression_mode": meta["compression_mode"],
                                "sha256": digest,
                                "packaged": "zip",
                                "mode": "auto_zip",
                                "archive_name": archive_name,
                                "auto_extract": True,
                                "origin_path": str(target),
                            }
                        )
                    else:
                        digest = await asyncio.to_thread(_sha256_file, str(target))
                        prepared_items.append(
                            {
                                "index": idx,
                                "name": target.name,
                                "filename": target.name,
                                "source_path": str(target),
                                "is_temp": False,
                                "size": raw_size,
                                "original_size": raw_size,
                                "compressed_size": raw_size,
                                "ratio_saved": 0.0,
                                "file_count": 1,
                                "compression_mode": "none",
                                "sha256": digest,
                                "packaged": "raw",
                                "mode": "individual",
                                "archive_name": "",
                                "auto_extract": False,
                                "origin_path": str(target),
                            }
                        )
        except HiddenFileError as exc:
            for item in prepared_items:
                if item.get("is_temp"):
                    _cleanup_file(item.get("source_path"))
            raise HTTPException(status_code=403, detail=str(exc))
        except FileNotFoundError as exc:
            for item in prepared_items:
                if item.get("is_temp"):
                    _cleanup_file(item.get("source_path"))
            raise HTTPException(status_code=404, detail=str(exc))
        except ValueError as exc:
            for item in prepared_items:
                if item.get("is_temp"):
                    _cleanup_file(item.get("source_path"))
            raise HTTPException(status_code=400, detail=str(exc))
        except Exception as exc:
            for item in prepared_items:
                if item.get("is_temp"):
                    _cleanup_file(item.get("source_path"))
            raise HTTPException(status_code=500, detail=str(exc))

        state["local_send_transfers"][transfer_id] = {
            "items": prepared_items,
            "created_at": time.time(),
        }
        public_items = [
            {k: v for k, v in item.items() if k not in ("source_path", "is_temp")}
            for item in prepared_items
        ]
        return {
            "transfer_id": transfer_id,
            "mode": body.mode,
            "items": public_items,
        }

    @api_app.get("/api/local/transfer/chunk/{transfer_id}/{item_index}")
    async def local_transfer_chunk(
        request: Request,
        transfer_id: str,
        item_index: int,
        offset: int = Query(default=0, ge=0),
        length: int = Query(default=65536, ge=1, le=CHUNK_SIZE_BYTES),
    ):
        _require_local(request)
        info = state["local_send_transfers"].get(transfer_id)
        if not info:
            raise HTTPException(status_code=404, detail="Prepared transfer not found")
        items = info["items"]
        if item_index < 0 or item_index >= len(items):
            raise HTTPException(status_code=404, detail="Transfer item not found")
        item = items[item_index]
        source_path = item["source_path"]
        total_size = int(item["size"])
        if not os.path.exists(source_path):
            raise HTTPException(status_code=404, detail="Transfer source missing")

        def _read_slice() -> bytes:
            with open(source_path, "rb") as src:
                src.seek(offset)
                return src.read(length)

        chunk = await asyncio.to_thread(_read_slice)
        eof = (offset + len(chunk)) >= total_size
        headers = {
            "X-Chunk-Offset": str(offset),
            "X-Chunk-Length": str(len(chunk)),
            "X-Item-Size": str(total_size),
            "X-Item-EOF": "true" if eof else "false",
        }
        return Response(content=chunk, media_type="application/octet-stream", headers=headers)

    @api_app.post("/api/local/transfer/finalize/{transfer_id}")
    async def local_transfer_finalize(request: Request, transfer_id: str):
        _require_local(request)
        _cleanup_send_transfer(transfer_id)
        return {"finalized": True, "transfer_id": transfer_id}

    @api_app.post("/api/local/transfer/receive/start")
    async def local_transfer_receive_start(request: Request, body: LocalReceiveStartBody):
        _require_local(request)
        raw_filename = body.filename.strip()
        if not raw_filename:
            raise HTTPException(status_code=400, detail="Missing filename")
        clean_name = os.path.basename(raw_filename.replace("\\", "/"))
        if not clean_name or clean_name.startswith("."):
            raise HTTPException(status_code=403, detail="Access to hidden or dot filename is forbidden")

        try:
            dest_dir = assert_not_hidden_or_dot(body.target_dir.strip() or fs_engine.default_receive_dir)
        except HiddenFileError as exc:
            raise HTTPException(status_code=403, detail=str(exc))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

        os.makedirs(dest_dir, exist_ok=True)
        fd, tmp_path = tempfile.mkstemp(prefix="proxshare_in_", suffix=".part", dir=str(dest_dir))
        os.close(fd)

        receive_id = str(uuid.uuid4())
        entry = None
        if body.record_activity:
            activity_id = body.activity_id.strip() or receive_id
            display_name = body.archive_name if (body.mode == "zip" and body.archive_name) else (
                clean_name[:-4] if (body.mode == "auto_zip" and clean_name.lower().endswith(".zip")) else clean_name
            )
            entry = _upsert_transfer_record(
                {
                    "id": activity_id,
                    "file": {
                        "id": encode_id("remote" if body.direction == "pull" else "local", body.source_path or clean_name),
                        "name": display_name,
                        "path": body.source_path or clean_name,
                        "type": "file",
                        "size": int(body.original_size or body.compressed_size),
                        "modifiedAt": int(time.time() * 1000),
                    },
                    "from": body.from_name or "Remote Peer",
                    "to": body.to_name or capabilities["device_name"],
                    "direction": body.direction,
                    "status": "transferring",
                    "stage": "transferring",
                    "progress": 0,
                    "speedMBps": 0.0,
                    "mode": body.mode,
                    "originalSize": int(body.original_size or body.compressed_size),
                    "compressedSize": int(body.compressed_size or body.original_size),
                    "ratioSaved": float(body.ratio_saved),
                    "archiveName": body.archive_name,
                    "autoExtracted": bool(body.auto_extract),
                    "fileCount": int(body.file_count),
                    "compressionMode": body.compression_mode,
                    "targetDir": str(dest_dir),
                }
            )

        state["local_receive_transfers"][receive_id] = {
            "tmp_path": tmp_path,
            "dest_dir": str(dest_dir),
            "filename": clean_name,
            "auto_extract": bool(body.auto_extract),
            "expected_sha256": body.expected_sha256.strip().lower(),
            "compressed_size": int(body.compressed_size or body.original_size),
            "received": 0,
            "started_at": time.monotonic(),
            "mode": body.mode,
            "entry": entry,
        }
        return {
            "receive_id": receive_id,
            "target_dir": str(dest_dir),
            "activity_id": entry["id"] if entry else "",
        }

    @api_app.post("/api/local/transfer/receive/chunk/{receive_id}")
    async def local_transfer_receive_chunk(request: Request, receive_id: str):
        _require_local(request)
        rec = state["local_receive_transfers"].get(receive_id)
        if not rec:
            raise HTTPException(status_code=404, detail="Receive session not found")
        tmp_path = rec["tmp_path"]
        chunk = await request.body()
        if chunk:
            def _append():
                with open(tmp_path, "ab") as out:
                    out.write(chunk)

            await asyncio.to_thread(_append)
            rec["received"] += len(chunk)
            entry = rec.get("entry")
            if entry is not None:
                elapsed = max(time.monotonic() - rec["started_at"], 0.001)
                entry["speedMBps"] = round((rec["received"] / elapsed) / (1024 * 1024), 2)
                total = rec["compressed_size"]
                entry["progress"] = min(99, int((rec["received"] / total) * 100)) if total > 0 else 99
        return {"ok": True, "received": rec["received"]}

    @api_app.post("/api/local/transfer/receive/finish/{receive_id}")
    async def local_transfer_receive_finish(
        request: Request,
        receive_id: str,
        body: Optional[LocalReceiveFinishBody] = None,
    ):
        _require_local(request)
        rec = state["local_receive_transfers"].pop(receive_id, None)
        if not rec:
            raise HTTPException(status_code=404, detail="Receive session not found")

        tmp_path = rec["tmp_path"]
        dest_dir = Path(rec["dest_dir"])
        clean_name = rec["filename"]
        entry = rec.get("entry")
        expected_sha = (body.sha256 if body and body.sha256 else rec["expected_sha256"]).strip().lower()
        auto_extract = rec["auto_extract"] if (body is None or body.auto_extract is None) else bool(body.auto_extract)

        try:
            actual_sha = await asyncio.to_thread(_sha256_file, tmp_path)
            if expected_sha and actual_sha.lower() != expected_sha:
                raise HTTPException(status_code=400, detail="SHA-256 checksum mismatch")

            elapsed = max(time.monotonic() - rec["started_at"], 0.001)
            computed_speed = round((rec["received"] / elapsed) / (1024 * 1024), 2)
            if body and body.speed_mbps > 0:
                computed_speed = round(float(body.speed_mbps), 2)

            if auto_extract and clean_name.lower().endswith(".zip"):
                if entry is not None:
                    entry["stage"] = "extracting"
                extracted = await asyncio.to_thread(safe_extract_zip, tmp_path, str(dest_dir))
                _cleanup_file(tmp_path)
                tmp_path = None
                extracted_sha = ""
                if len(extracted) == 1:
                    extracted_sha = await asyncio.to_thread(_sha256_file, extracted[0])
                if entry is not None:
                    entry["progress"] = 100
                    entry["speedMBps"] = computed_speed
                    entry["status"] = "completed"
                    entry["stage"] = "completed"
                    entry["autoExtracted"] = True
                    if extracted_sha:
                        entry["sha256"] = extracted_sha
                return {
                    "saved": extracted[0] if len(extracted) == 1 else str(dest_dir),
                    "filename": os.path.basename(extracted[0]) if len(extracted) == 1 else clean_name,
                    "size": rec["received"],
                    "sha256": actual_sha,
                    "extracted_sha256": extracted_sha,
                    "extracted_files": extracted,
                    "auto_extracted": True,
                }

            final_path = dest_dir / clean_name
            assert_not_hidden_or_dot(final_path)
            await asyncio.to_thread(shutil.move, tmp_path, str(final_path))
            tmp_path = None
            if entry is not None:
                entry["progress"] = 100
                entry["speedMBps"] = computed_speed
                entry["status"] = "completed"
                entry["stage"] = "completed"
                entry["sha256"] = actual_sha
            return {
                "saved": str(final_path),
                "filename": clean_name,
                "size": rec["received"],
                "sha256": actual_sha,
                "extracted_files": [],
                "auto_extracted": False,
            }
        except HiddenFileError as exc:
            if entry is not None:
                entry["status"] = "failed"
                entry["stage"] = "failed"
            raise HTTPException(status_code=403, detail=str(exc))
        except HTTPException:
            if entry is not None:
                entry["status"] = "failed"
                entry["stage"] = "failed"
            raise
        except Exception as exc:
            if entry is not None:
                entry["status"] = "failed"
                entry["stage"] = "failed"
            raise HTTPException(status_code=500, detail=str(exc))
        finally:
            _cleanup_file(tmp_path)

    @api_app.post("/api/local/transfer/receive/abort/{receive_id}")
    async def local_transfer_receive_abort(request: Request, receive_id: str):
        _require_local(request)
        rec = state["local_receive_transfers"].pop(receive_id, None)
        if not rec:
            return {"aborted": False}
        _cleanup_file(rec.get("tmp_path"))
        entry = rec.get("entry")
        if entry is not None:
            entry["status"] = "failed"
            entry["stage"] = "failed"
        return {"aborted": True}

    @api_app.websocket("/api/dev/signaling/{room_code}")
    async def dev_signaling_ws(websocket: WebSocket, room_code: str):
        if not _local_signaling_enabled():
            await websocket.close(code=1008)
            return
        host = websocket.client.host if websocket.client else ""
        if host not in ("127.0.0.1", "::1", "localhost", "testclient"):
            await websocket.close(code=1008)
            return
        if not _ROOM_CODE_RE.fullmatch(room_code):
            await websocket.close(code=1008)
            return
        await websocket.accept()
        rooms = state["local_signaling_rooms"]
        room = rooms.setdefault(room_code, set())
        room.add(websocket)
        try:
            while True:
                raw = await websocket.receive_text()
                dead = []
                for peer_ws in list(room):
                    if peer_ws is websocket:
                        continue
                    try:
                        await peer_ws.send_text(raw)
                    except Exception:
                        dead.append(peer_ws)
                for peer_ws in dead:
                    room.discard(peer_ws)
        except Exception:
            pass
        finally:
            room.discard(websocket)
            if not room:
                rooms.pop(room_code, None)

    def store_oauth_payload(
        code: str = "",
        access_token: str = "",
        refresh_token: str = "",
        token_type: str = "",
        token_hash: str = "",
        error: str = "",
        error_description: str = "",
    ) -> bool:
        clean = {
            "code": code.strip(),
            "access_token": access_token.strip(),
            "refresh_token": refresh_token.strip(),
            "token_type": token_type.strip(),
            "token_hash": token_hash.strip(),
            "error": error.strip(),
            "error_description": error_description.strip(),
            "received_at": time.time(),
        }
        has_payload = any(
            [
                clean["code"],
                clean["access_token"],
                clean["token_hash"],
                clean["error"],
                clean["error_description"],
            ]
        )
        if not has_payload:
            return False
        state["oauth_pending"] = clean
        return True

    def handle_oauth_redirect(request: Request) -> HTMLResponse:
        qp = request.query_params
        code = qp.get("code", "")
        token_hash = qp.get("token_hash", "")
        err = qp.get("error", "")
        err_desc = qp.get("error_description", "")
        captured = store_oauth_payload(
            code=code,
            token_hash=token_hash,
            error=err,
            error_description=err_desc,
        )
        if err or err_desc:
            html_doc = _render_oauth_callback_html(
                "Sign-in could not be completed",
                err_desc or err,
                is_error=True,
                server_captured=captured,
            )
        elif captured:
            html_doc = _render_oauth_callback_html(
                "You're signed in to ProxShare",
                "Your session has been handed off to the desktop app.",
                is_error=False,
                server_captured=True,
            )
        else:
            html_doc = _render_oauth_callback_html(
                "Finishing sign-in…",
                "Handing your session back to ProxShare on this PC.",
                is_error=False,
                server_captured=False,
            )
        return HTMLResponse(content=html_doc, headers={"Cache-Control": "no-store"})

    @api_app.get("/")
    async def root_entry(request: Request):
        qp = request.query_params
        if any(qp.get(key) for key in ("code", "error", "error_description", "token_hash")):
            _require_local(request)
            return handle_oauth_redirect(request)
        ui_dir = _resolve_ui_dir()
        if ui_dir is not None:
            index_file = ui_dir / "index.html"
            if index_file.exists():
                return FileResponse(str(index_file), media_type="text/html")
        return HTMLResponse(content=f"<h1>{APP_NAME} Backend Running</h1>")

    @api_app.get("/auth/callback", response_class=HTMLResponse)
    async def auth_callback(request: Request):
        _require_local(request)
        return handle_oauth_redirect(request)

    @api_app.post("/api/auth/oauth-complete")
    async def oauth_complete(request: Request, body: OAuthCompleteBody):
        _require_local(request)
        stored = store_oauth_payload(
            code=body.code,
            access_token=body.access_token,
            refresh_token=body.refresh_token,
            token_type=body.token_type,
            token_hash=body.token_hash,
            error=body.error,
            error_description=body.error_description,
        )
        return {"stored": stored}

    @api_app.get("/api/auth/oauth-pending")
    async def oauth_pending(request: Request):
        _require_local(request)
        payload = state.get("oauth_pending")
        state["oauth_pending"] = None
        if not payload:
            return {"pending": None}
        if time.time() - float(payload.get("received_at", 0)) > 300:
            return {"pending": None}
        return {"pending": payload}

    @api_app.post("/api/auth/focus-window")
    async def auth_focus_window(request: Request):
        _require_local(request)
        try:
            from backend.webview_app import focus_app_window

            focus_app_window()
        except Exception:
            pass
        return {"ok": True}

    mount_static_files_api(api_app)
    return api_app


def _resolve_ui_dir() -> Optional[Path]:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        ui_path = Path(sys._MEIPASS) / "ui"
        if ui_path.exists():
            return ui_path

    dev_dist_path = Path(__file__).resolve().parent.parent.parent / "desktop-ui" / "dist"
    if dev_dist_path.exists():
        return dev_dist_path

    build_dist_path = Path(__file__).resolve().parent.parent / "build" / "dist" / "ui"
    if build_dist_path.exists():
        return build_dist_path

    return None


def mount_static_files_api(api_app):
    ui_dir = _resolve_ui_dir()
    if ui_dir is not None:
        api_app.mount("/", StaticFiles(directory=str(ui_dir), html=True), name="ui")

import argparse
import asyncio
import logging
import sys
import threading
import time
import urllib.request
from pathlib import Path

import uvicorn

sys.path.insert(0, str(Path(__file__).parent))

from backend.api import create_api_app
from backend.config import Config
from backend.constants import APP_NAME
from backend.discovery import ProximityDiscovery
from backend.filesystem import FileSystemEngine
from backend.hardware import detect_capabilities
from backend.relay_client import RelayClient
from backend.session import SessionManager
from backend.webview_app import WebViewApp

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger(__name__)


class ProxShareApp:
    def __init__(
        self,
        tray_mode=False,
        config_path=None,
        port_override=None,
        host_override=None,
        peer_id_override=None,
        receive_dir_override=None,
        disable_discovery=False,
    ):
        self.tray_mode = tray_mode
        self.config = Config(config_path) if config_path else Config()
        if peer_id_override:
            self.config.update({"peer_id": peer_id_override})
        if receive_dir_override:
            self.config.update({"default_dir": receive_dir_override})
        self.port = port_override or self.config.local_port
        self.host = host_override or "0.0.0.0"
        self.capabilities = detect_capabilities()
        self.fs_engine = FileSystemEngine(self.config.default_dir)
        self.session_manager = SessionManager(
            local_peer_id=self.config.peer_id,
            device_name=self.capabilities["device_name"],
            device_type=self.capabilities["device_type"],
            device_fingerprint=self.capabilities["device_fingerprint"],
        )
        self.relay_client = RelayClient(
            self.config,
            fs_engine=self.fs_engine,
            session_manager=self.session_manager,
        )
        self.disable_discovery = disable_discovery
        self.discovery = ProximityDiscovery(
            peer_id=self.config.peer_id,
            device_name=self.capabilities["device_name"],
            device_type=self.capabilities["device_type"],
            device_fingerprint=self.capabilities["device_fingerprint"],
            ip=self.capabilities["primary_ip"],
            port=self.port,
            state_provider=lambda: {
                "busy": self.session_manager.active,
                "pairing_open": not self.session_manager.active,
            },
        )
        self.api_app = create_api_app(
            self.config,
            self.relay_client,
            fs_engine=self.fs_engine,
            session_manager=self.session_manager,
            capabilities=self.capabilities,
            discovery=self.discovery,
            port=self.port,
        )
        self.relay_task = None
        self.server_task = None
        self._server = None
        self._loop = None
        self._ready = threading.Event()
        self._stopped = threading.Event()

    def request_shutdown(self):
        if self.discovery:
            self.discovery.stop()
        if self._server:
            self._server.should_exit = True
        if self._loop and not self._loop.is_closed():
            try:
                self._loop.call_soon_threadsafe(
                    lambda: asyncio.create_task(self.relay_client.disconnect())
                )
            except Exception:
                pass

    async def run(self):
        self._loop = asyncio.get_running_loop()
        mode = "tray" if self.tray_mode else "UI"
        logger.info(
            f"Starting {APP_NAME} ({mode}, {self.capabilities['device_type']}) on http://{self.host}:{self.port}"
        )

        if self.discovery and not self.disable_discovery:
            self.discovery.start()

        if self.config.relay_url:
            self.relay_task = asyncio.create_task(self.relay_client.run_forever())

        self._server = uvicorn.Server(
            uvicorn.Config(
                self.api_app,
                host=self.host,
                port=self.port,
                log_level="warning",
            )
        )
        self.server_task = asyncio.create_task(self._server.serve())
        self._ready.set()

        try:
            await self.server_task
        except asyncio.CancelledError:
            pass
        finally:
            if self.discovery:
                self.discovery.stop()
            await self.relay_client.disconnect()
            if self.relay_task:
                self.relay_task.cancel()
            self._stopped.set()


def _wait_for_server(port: int, stopped_event: threading.Event, timeout: float = 12.0) -> bool:
    deadline = time.time() + timeout
    url = f"http://127.0.0.1:{port}/api/status"
    while time.time() < deadline:
        if stopped_event.is_set():
            return False
        try:
            with urllib.request.urlopen(url, timeout=1.0) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.15)
    return False


def main():
    parser = argparse.ArgumentParser(description=f"{APP_NAME} Desktop Backend")
    parser.add_argument("--tray", action="store_true")
    parser.add_argument("--port", type=int)
    parser.add_argument("--host", type=str)
    parser.add_argument("--peer-id", type=str)
    parser.add_argument("--receive-dir", type=str)
    parser.add_argument("--no-discovery", action="store_true")
    parser.add_argument("--config", type=str)
    parser.add_argument("--debug", action="store_true")
    args = parser.parse_args()

    if args.debug:
        logging.getLogger().setLevel(logging.DEBUG)

    app = ProxShareApp(
        tray_mode=args.tray,
        config_path=args.config,
        port_override=args.port,
        host_override=args.host,
        peer_id_override=args.peer_id,
        receive_dir_override=args.receive_dir,
        disable_discovery=args.no_discovery,
    )

    if args.tray:
        asyncio.run(app.run())
        return

    backend_thread = threading.Thread(target=lambda: asyncio.run(app.run()), daemon=True)
    backend_thread.start()

    if not _wait_for_server(app.port, app._stopped):
        app.request_shutdown()
        backend_thread.join(timeout=2.0)
        return

    try:
        webview_app = WebViewApp(
            api_url=f"http://127.0.0.1:{app.port}",
            title=f"{APP_NAME} - {app.capabilities['device_name']}",
            on_close=app.request_shutdown,
        )
        webview_app.start(debug=args.debug)
    finally:
        app.request_shutdown()
        backend_thread.join(timeout=3.0)


if __name__ == "__main__":
    main()

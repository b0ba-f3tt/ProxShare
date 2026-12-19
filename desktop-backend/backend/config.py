import json
import logging
import os
import socket
from pathlib import Path
from typing import Optional

from backend.constants import APP_NAME, DEFAULT_PORT


class Config:
    DEFAULT_CONFIG = {
        "peer_id": "",
        "relay_url": "",
        "token": "",
        "default_dir": str(Path.home() / "Downloads" / APP_NAME),
        "local_port": DEFAULT_PORT,
        "start_in_tray": False,
        "tray_start_delay": 5,
        "poll_interval": 30,
    }

    def __init__(self, config_path: Optional[str] = None):
        self.logger = logging.getLogger(__name__)
        env_config = os.environ.get("PROXSHARE_CONFIG")
        if env_config and not config_path:
            config_path = env_config

        self.config_path = Path(config_path) if config_path else None

        if self.config_path and self.config_path.exists():
            self.data = self._load_config()
        else:
            if self.config_path:
                self.logger.warning(f"Config file not found at {self.config_path}, using defaults")
            self.data = self.DEFAULT_CONFIG.copy()

        if not self.data.get("peer_id"):
            host = (socket.gethostname() or "pc").lower().replace(" ", "-")
            self.data["peer_id"] = host

        if not self.data.get("default_dir"):
            self.data["default_dir"] = str(Path.home() / "Downloads" / APP_NAME)

        self._validate_config()

    def _load_config(self) -> dict:
        try:
            with open(self.config_path, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                data = {**self.DEFAULT_CONFIG, **loaded}
                self.logger.info(f"Loaded config from {self.config_path}")
                return data
        except (json.JSONDecodeError, IOError) as exc:
            self.logger.error(f"Error loading config: {exc}, using defaults")
            return self.DEFAULT_CONFIG.copy()

    def _validate_config(self):
        if not 1024 <= int(self.data["local_port"]) <= 65535:
            raise ValueError(f"Invalid port number: {self.data['local_port']}")

    @property
    def peer_id(self) -> str:
        return str(self.data["peer_id"])

    @property
    def relay_url(self) -> str:
        return str(self.data.get("relay_url", ""))

    @property
    def token(self) -> str:
        return str(self.data.get("token", ""))

    @property
    def default_dir(self) -> str:
        return str(self.data["default_dir"])

    @property
    def local_port(self) -> int:
        return int(self.data["local_port"])

    @property
    def start_in_tray(self) -> bool:
        return bool(self.data.get("start_in_tray", False))

    @property
    def tray_start_delay(self) -> int:
        return int(self.data.get("tray_start_delay", 5))

    @property
    def poll_interval(self) -> int:
        return int(self.data.get("poll_interval", 30))

    def reload(self) -> None:
        self.data = self._load_config()
        self._validate_config()

    def save(self, config_path: Optional[str] = None) -> None:
        save_path = Path(config_path) if config_path else self.config_path
        if save_path is None:
            return
        save_path.parent.mkdir(parents=True, exist_ok=True)
        with open(save_path, "w", encoding="utf-8") as f:
            json.dump(self.data, f, indent=2)

    def update(self, updates: dict) -> None:
        self.data.update(updates)
        self._validate_config()

    def get(self, key: str, default=None):
        return self.data.get(key, default)

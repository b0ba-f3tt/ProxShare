import hmac
import secrets
import threading
import time
from typing import Dict, List, Optional, Set


class SessionLockedError(PermissionError):
    pass


class PairingAuthError(PermissionError):
    pass


class SessionAuthError(PermissionError):
    pass


def _generate_pin() -> str:
    return f"{secrets.randbelow(900000) + 100000}"


class SessionManager:
    def __init__(
        self,
        local_peer_id: str,
        device_name: str,
        device_type: str,
        device_fingerprint: str,
    ):
        self.local_peer_id = local_peer_id
        self.device_name = device_name
        self.device_type = device_type
        self.device_fingerprint = device_fingerprint
        self._lock = threading.Lock()
        self._pairing_pin = _generate_pin()
        self._trusted: Dict[str, Dict] = {}
        self._active = False
        self._session_id: Optional[str] = None
        self._session_token: Optional[str] = None
        self._peer_a: Optional[str] = None
        self._peer_b: Optional[str] = None
        self._remote_peer: Optional[Dict] = None
        self._transport: Optional[str] = None
        self._role: Optional[str] = None
        self._locked_at: Optional[int] = None

    @property
    def pairing_pin(self) -> str:
        with self._lock:
            return self._pairing_pin

    @property
    def active(self) -> bool:
        with self._lock:
            return self._active

    @property
    def session_token(self) -> Optional[str]:
        with self._lock:
            return self._session_token

    @property
    def transport(self) -> Optional[str]:
        with self._lock:
            return self._transport

    def regenerate_pin(self) -> str:
        with self._lock:
            self._pairing_pin = _generate_pin()
            return self._pairing_pin

    def add_trusted_device(self, device: Dict) -> None:
        fp = str(device.get("device_fingerprint", "")).strip()
        if not fp:
            return
        with self._lock:
            self._trusted[fp] = {
                "device_fingerprint": fp,
                "device_name": str(device.get("device_name") or fp[:8]),
                "device_type": "laptop" if device.get("device_type") == "laptop" else "desktop",
                "last_ip": str(device.get("last_ip", "")),
                "last_port": int(device.get("last_port", 8765)),
                "last_seen": int(time.time() * 1000),
            }

    def remove_trusted_device(self, fingerprint: str) -> bool:
        with self._lock:
            return self._trusted.pop(fingerprint, None) is not None

    def list_trusted_devices(self) -> List[Dict]:
        with self._lock:
            return list(self._trusted.values())

    def trusted_fingerprints(self) -> Set[str]:
        with self._lock:
            return set(self._trusted.keys())

    def pair_as_host(
        self,
        requester_peer_id: str,
        requester_name: str,
        requester_device_type: str,
        requester_ip: str,
        requester_port: int,
        pin: str = "",
        requester_fingerprint: str = "",
        transport: str = "direct",
    ) -> Dict:
        clean_peer = requester_peer_id.strip()
        if not clean_peer:
            raise PairingAuthError("Missing requester peer identifier")

        with self._lock:
            if self._active and clean_peer not in (self._peer_a, self._peer_b):
                raise SessionLockedError("Session locked to 2 authenticated peers")

            if self._active and clean_peer in (self._peer_a, self._peer_b):
                return {
                    "session_id": self._session_id,
                    "session_token": self._session_token,
                    "peer_a": self._peer_a,
                    "peer_b": self._peer_b,
                    "host": {
                        "peer_id": self.local_peer_id,
                        "device_name": self.device_name,
                        "device_type": self.device_type,
                        "device_fingerprint": self.device_fingerprint,
                    },
                }

            pin_ok = bool(pin) and hmac.compare_digest(pin.strip(), self._pairing_pin)
            trust_ok = bool(requester_fingerprint) and requester_fingerprint in self._trusted

            if not (pin_ok or trust_ok):
                raise PairingAuthError("Invalid pairing code")

            self._session_id = secrets.token_hex(16)
            self._session_token = secrets.token_urlsafe(32)
            self._peer_a = self.local_peer_id
            self._peer_b = clean_peer
            self._active = True
            self._transport = transport
            self._role = "host"
            self._locked_at = int(time.time() * 1000)
            self._remote_peer = {
                "peer_id": clean_peer,
                "device_name": requester_name or clean_peer,
                "device_type": "laptop" if requester_device_type == "laptop" else "desktop",
                "device_fingerprint": requester_fingerprint,
                "ip": requester_ip,
                "port": int(requester_port),
            }

            if requester_fingerprint:
                self._trusted[requester_fingerprint] = {
                    "device_fingerprint": requester_fingerprint,
                    "device_name": requester_name or clean_peer,
                    "device_type": "laptop" if requester_device_type == "laptop" else "desktop",
                    "last_ip": requester_ip,
                    "last_port": int(requester_port),
                    "last_seen": self._locked_at,
                }

            return {
                "session_id": self._session_id,
                "session_token": self._session_token,
                "peer_a": self._peer_a,
                "peer_b": self._peer_b,
                "host": {
                    "peer_id": self.local_peer_id,
                    "device_name": self.device_name,
                    "device_type": self.device_type,
                    "device_fingerprint": self.device_fingerprint,
                },
            }

    def activate_guest_session(
        self,
        host_peer_id: str,
        host_name: str,
        host_device_type: str,
        host_ip: str,
        host_port: int,
        session_id: str,
        session_token: str,
        host_fingerprint: str = "",
        transport: str = "direct",
    ) -> Dict:
        with self._lock:
            if self._active and host_peer_id not in (self._peer_a, self._peer_b):
                raise SessionLockedError("Session locked to 2 authenticated peers")
            self._active = True
            self._session_id = session_id
            self._session_token = session_token
            self._peer_a = host_peer_id
            self._peer_b = self.local_peer_id
            self._transport = transport
            self._role = "guest"
            self._locked_at = int(time.time() * 1000)
            self._remote_peer = {
                "peer_id": host_peer_id,
                "device_name": host_name or host_peer_id,
                "device_type": "laptop" if host_device_type == "laptop" else "desktop",
                "device_fingerprint": host_fingerprint,
                "ip": host_ip,
                "port": int(host_port),
            }
            if host_fingerprint:
                self._trusted[host_fingerprint] = {
                    "device_fingerprint": host_fingerprint,
                    "device_name": host_name or host_peer_id,
                    "device_type": "laptop" if host_device_type == "laptop" else "desktop",
                    "last_ip": host_ip,
                    "last_port": int(host_port),
                    "last_seen": self._locked_at,
                }
            return self._snapshot_unlocked(include_pin=True)

    def authorize_peer_request(self, peer_id: str, token: str) -> None:
        with self._lock:
            if not self._active or not self._session_token:
                raise SessionAuthError("No active paired session")
            if peer_id not in (self._peer_a, self._peer_b):
                raise SessionLockedError("Session locked to 2 authenticated peers")
            if not token or not hmac.compare_digest(token, self._session_token):
                raise SessionAuthError("Invalid session token")

    def disconnect(self) -> Optional[Dict]:
        with self._lock:
            previous_remote = dict(self._remote_peer) if self._remote_peer else None
            self._active = False
            self._session_id = None
            self._session_token = None
            self._peer_a = None
            self._peer_b = None
            self._remote_peer = None
            self._transport = None
            self._role = None
            self._locked_at = None
            self._pairing_pin = _generate_pin()
            return previous_remote

    def _snapshot_unlocked(self, include_pin: bool = False) -> Dict:
        data = {
            "active": self._active,
            "locked": self._active,
            "session_id": self._session_id,
            "peer_a": self._peer_a,
            "peer_b": self._peer_b,
            "role": self._role,
            "transport": self._transport,
            "locked_at": self._locked_at,
            "remote_peer": dict(self._remote_peer) if self._remote_peer else None,
        }
        if include_pin:
            data["pairing_pin"] = self._pairing_pin
        return data

    def get_state(self, include_pin: bool = False) -> Dict:
        with self._lock:
            return self._snapshot_unlocked(include_pin=include_pin)

    def get_remote_connection(self) -> Optional[Dict]:
        with self._lock:
            if not self._active or not self._remote_peer or not self._session_token:
                return None
            return {
                **self._remote_peer,
                "session_token": self._session_token,
                "session_id": self._session_id,
                "transport": self._transport,
            }

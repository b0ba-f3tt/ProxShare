import json
import logging
import os
import socket
import struct
import threading
import time
from typing import Callable, Dict, List, Optional

from backend.constants import DISCOVERY_MAGIC, DISCOVERY_MULTICAST_GROUP, DISCOVERY_PORT

logger = logging.getLogger(__name__)


class ProximityDiscovery:
    def __init__(
        self,
        peer_id: str,
        device_name: str,
        device_type: str,
        device_fingerprint: str,
        ip: str,
        port: int,
        state_provider: Optional[Callable[[], Dict]] = None,
        discovery_port: int = DISCOVERY_PORT,
        stale_after: float = 12.0,
    ):
        self.peer_id = peer_id
        self.device_name = device_name
        self.device_type = device_type
        self.device_fingerprint = device_fingerprint
        self.ip = ip
        self.port = port
        self.state_provider = state_provider
        self.discovery_port = int(os.environ.get("PROXSHARE_DISCOVERY_PORT", str(discovery_port)))
        self.interval = 4.0 if device_type == "desktop" else 2.5
        self.stale_after = stale_after
        self._peers: Dict[str, Dict] = {}
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._recv_thread: Optional[threading.Thread] = None
        self._send_thread: Optional[threading.Thread] = None
        self._sock: Optional[socket.socket] = None
        self._use_multicast = False

    def _build_beacon(self) -> bytes:
        extra = self.state_provider() if self.state_provider else {}
        payload = {
            "magic": DISCOVERY_MAGIC,
            "peer_id": self.peer_id,
            "device_name": self.device_name,
            "device_type": self.device_type,
            "device_fingerprint": self.device_fingerprint,
            "ip": self.ip,
            "port": self.port,
            "busy": bool(extra.get("busy", False)),
            "pairing_open": bool(extra.get("pairing_open", True)),
            "ts": int(time.time() * 1000),
        }
        return json.dumps(payload).encode("utf-8")

    def _open_socket(self) -> Optional[socket.socket]:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        try:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            sock.bind(("", self.discovery_port))
            sock.settimeout(1.0)
            try:
                mreq = struct.pack("4sl", socket.inet_aton(DISCOVERY_MULTICAST_GROUP), socket.INADDR_ANY)
                sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, mreq)
                sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 1)
                sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_LOOP, 1)
                self._use_multicast = True
            except OSError:
                self._use_multicast = False
            return sock
        except OSError as exc:
            logger.debug(f"UDP discovery socket unavailable: {exc}")
            sock.close()
            return None

    def start(self):
        if self._recv_thread is not None:
            return
        self._stop_event.clear()
        self._sock = self._open_socket()
        if self._sock is None:
            return
        self._recv_thread = threading.Thread(target=self._recv_loop, daemon=True)
        self._send_thread = threading.Thread(target=self._send_loop, daemon=True)
        self._recv_thread.start()
        self._send_thread.start()

    def stop(self):
        self._stop_event.set()
        if self._sock is not None:
            try:
                self._sock.close()
            except OSError:
                pass
            self._sock = None
        self._recv_thread = None
        self._send_thread = None

    def _send_loop(self):
        while not self._stop_event.is_set():
            sock = self._sock
            if sock is None:
                break
            data = self._build_beacon()
            try:
                if self._use_multicast:
                    sock.sendto(data, (DISCOVERY_MULTICAST_GROUP, self.discovery_port))
                sock.sendto(data, ("255.255.255.255", self.discovery_port))
            except OSError:
                pass
            self._stop_event.wait(self.interval)

    def _recv_loop(self):
        while not self._stop_event.is_set():
            sock = self._sock
            if sock is None:
                break
            try:
                raw, addr = sock.recvfrom(4096)
                msg = json.loads(raw.decode("utf-8"))
                if msg.get("magic") != DISCOVERY_MAGIC:
                    continue
                peer_id = str(msg.get("peer_id", ""))
                if not peer_id or peer_id == self.peer_id:
                    continue
                peer_ip = str(msg.get("ip") or addr[0])
                if peer_ip in ("0.0.0.0", ""):
                    peer_ip = addr[0]
                if addr[0] == "127.0.0.1" and peer_ip == self.ip and int(msg.get("port", 0)) != self.port:
                    peer_ip = "127.0.0.1"
                entry = {
                    "peer_id": peer_id,
                    "device_name": str(msg.get("device_name") or peer_id),
                    "device_type": "laptop" if msg.get("device_type") == "laptop" else "desktop",
                    "device_fingerprint": str(msg.get("device_fingerprint", "")),
                    "ip": peer_ip,
                    "port": int(msg.get("port", 8765)),
                    "busy": bool(msg.get("busy", False)),
                    "pairing_open": bool(msg.get("pairing_open", True)),
                    "last_seen": time.time(),
                    "last_seen_ms": int(time.time() * 1000),
                    "source": "proximity",
                }
                with self._lock:
                    self._peers[peer_id] = entry
            except socket.timeout:
                continue
            except OSError:
                if self._stop_event.is_set():
                    break
            except Exception:
                continue

    def register_peer(self, entry: Dict):
        peer_id = str(entry.get("peer_id", ""))
        if not peer_id or peer_id == self.peer_id:
            return
        with self._lock:
            self._peers[peer_id] = {
                "peer_id": peer_id,
                "device_name": str(entry.get("device_name") or peer_id),
                "device_type": "laptop" if entry.get("device_type") == "laptop" else "desktop",
                "device_fingerprint": str(entry.get("device_fingerprint", "")),
                "ip": str(entry.get("ip", "127.0.0.1")),
                "port": int(entry.get("port", 8765)),
                "busy": bool(entry.get("busy", False)),
                "pairing_open": bool(entry.get("pairing_open", True)),
                "last_seen": time.time(),
                "last_seen_ms": int(time.time() * 1000),
                "source": str(entry.get("source", "proximity")),
            }

    def get_nearby_peers(self) -> List[Dict]:
        now = time.time()
        result: List[Dict] = []
        with self._lock:
            stale = [pid for pid, info in self._peers.items() if now - info["last_seen"] > self.stale_after]
            for pid in stale:
                del self._peers[pid]
            for info in self._peers.values():
                result.append(
                    {
                        "peer_id": info["peer_id"],
                        "device_name": info["device_name"],
                        "device_type": info["device_type"],
                        "device_fingerprint": info["device_fingerprint"],
                        "ip": info["ip"],
                        "port": info["port"],
                        "busy": info["busy"],
                        "pairing_open": info["pairing_open"],
                        "last_seen_ms": info["last_seen_ms"],
                        "source": info["source"],
                    }
                )
        result.sort(key=lambda item: item["device_name"].lower())
        return result

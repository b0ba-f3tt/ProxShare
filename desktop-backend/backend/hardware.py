import hashlib
import logging
import platform
import socket
import subprocess
import sys
import uuid
from typing import Dict, List, Optional

import psutil

logger = logging.getLogger(__name__)

LAPTOP_CHASSIS_TYPES = {8, 9, 10, 11, 12, 14, 18, 21, 30, 31, 32}
VIRTUAL_ADAPTER_TOKENS = (
    "loopback",
    "vethernet",
    "virtual",
    "vmware",
    "vbox",
    "docker",
    "wsl",
    "hyper-v",
    "npcap",
    "tap-",
    "tun",
)

_cached_capabilities: Optional[Dict] = None


def _detect_primary_ip() -> str:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("10.255.255.255", 1))
        ip = sock.getsockname()[0]
        if ip and not ip.startswith("127."):
            return ip
    except OSError:
        pass
    finally:
        sock.close()
    return "127.0.0.1"


def _detect_device_type() -> str:
    try:
        battery = psutil.sensors_battery()
        if battery is not None:
            return "laptop"
    except Exception:
        pass

    if sys.platform == "win32":
        try:
            proc = subprocess.run(
                [
                    "powershell",
                    "-NoProfile",
                    "-Command",
                    "(Get-CimInstance -ClassName Win32_SystemEnclosure -ErrorAction SilentlyContinue).ChassisTypes",
                ],
                capture_output=True,
                text=True,
                timeout=3,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if proc.returncode == 0 and proc.stdout.strip():
                for token in proc.stdout.split():
                    if token.isdigit() and int(token) in LAPTOP_CHASSIS_TYPES:
                        return "laptop"
        except Exception as exc:
            logger.debug(f"WMI chassis detection skipped: {exc}")

    return "desktop"


def _check_hotspot_capable(device_type: str, has_wifi: bool) -> bool:
    if device_type != "laptop" or not has_wifi:
        return False
    if sys.platform != "win32":
        return True
    try:
        proc = subprocess.run(
            ["netsh", "wlan", "show", "drivers"],
            capture_output=True,
            text=True,
            timeout=3,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if proc.returncode == 0:
            out = proc.stdout.lower()
            if "hosted network supported  : yes" in out or "wi-fi direct" in out:
                return True
            if "interface name" in out:
                return True
    except Exception:
        pass
    return has_wifi


def _collect_interfaces(device_type: str) -> Dict:
    addrs = psutil.net_if_addrs()
    stats = psutil.net_if_stats()
    local_ips: List[str] = []
    ethernet_lan = False
    wifi = False
    bluetooth = False

    for name, iface_addrs in addrs.items():
        lowered = name.lower()
        is_virtual = any(tok in lowered for tok in VIRTUAL_ADAPTER_TOKENS)
        stat = stats.get(name)
        is_up = bool(stat.isup) if stat else True

        if not is_virtual:
            if any(tok in lowered for tok in ("wi-fi", "wifi", "wlan", "wireless")):
                wifi = True
            elif any(tok in lowered for tok in ("ethernet", "local area connection")) or lowered.startswith(("eth", "en")):
                if "bluetooth" not in lowered:
                    ethernet_lan = True
            if device_type == "laptop" and any(tok in lowered for tok in ("bluetooth", "bth")):
                bluetooth = True

        if is_up and not is_virtual:
            for addr in iface_addrs:
                if addr.family == socket.AF_INET and addr.address:
                    if not addr.address.startswith("127.") and addr.address not in local_ips:
                        local_ips.append(addr.address)

    if device_type == "laptop" and not bluetooth and sys.platform == "win32":
        try:
            proc = subprocess.run(
                [
                    "powershell",
                    "-NoProfile",
                    "-Command",
                    "if (Get-PnpDevice -Class Bluetooth -Status OK -ErrorAction SilentlyContinue) { 'yes' }",
                ],
                capture_output=True,
                text=True,
                timeout=3,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if proc.returncode == 0 and "yes" in proc.stdout.lower():
                bluetooth = True
        except Exception:
            pass

    primary_ip = _detect_primary_ip()
    if primary_ip == "127.0.0.1" and local_ips:
        preferred = [ip for ip in local_ips if not ip.startswith("169.254.")]
        primary_ip = preferred[0] if preferred else local_ips[0]

    if primary_ip != "127.0.0.1" and primary_ip not in local_ips:
        local_ips.insert(0, primary_ip)

    if not local_ips:
        local_ips = ["127.0.0.1"]

    hotspot_capable = _check_hotspot_capable(device_type, wifi)

    return {
        "local_ips": local_ips,
        "primary_ip": primary_ip,
        "ethernet_lan": ethernet_lan,
        "wifi": wifi,
        "hotspot_capable": hotspot_capable,
        "bluetooth": bluetooth if device_type == "laptop" else False,
    }


def _compute_fingerprint(device_name: str) -> str:
    raw = f"{device_name}|{platform.system()}|{platform.machine()}|{uuid.getnode()}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24]


def detect_capabilities(force_refresh: bool = False) -> Dict:
    global _cached_capabilities
    if _cached_capabilities is not None and not force_refresh:
        return _cached_capabilities

    device_name = socket.gethostname() or "Unknown-PC"
    device_type = _detect_device_type()
    net = _collect_interfaces(device_type)

    if device_type == "laptop":
        transports = []
        if net["wifi"]:
            transports.append("wifi")
        if net["hotspot_capable"]:
            transports.append("hotspot")
        if net["bluetooth"]:
            transports.append("bluetooth")
        if net["ethernet_lan"]:
            transports.append("ethernet_lan")
        if not transports:
            transports.append("direct_ip")
    else:
        transports = ["ethernet_lan", "direct_ip"] if net["ethernet_lan"] else ["direct_ip"]

    _cached_capabilities = {
        "device_name": device_name,
        "device_type": device_type,
        "device_fingerprint": _compute_fingerprint(device_name),
        "primary_ip": net["primary_ip"],
        "local_ips": net["local_ips"],
        "ethernet_lan": net["ethernet_lan"],
        "wifi": net["wifi"],
        "hotspot_capable": net["hotspot_capable"],
        "bluetooth": net["bluetooth"],
        "transports": transports,
        "platform": platform.system(),
    }
    return _cached_capabilities

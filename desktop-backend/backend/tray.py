import logging
import os
import sys
import threading
import time
from pathlib import Path

from backend.constants import APP_NAME

try:
    import pystray
    from PIL import Image, ImageDraw

    PYSTRAY_AVAILABLE = True
except ImportError:
    PYSTRAY_AVAILABLE = False

logger = logging.getLogger(__name__)


def _resolve_asset_path(filename: str) -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        candidate = Path(sys._MEIPASS) / "assets" / filename
        if candidate.exists():
            return candidate
    return Path(__file__).resolve().parent.parent / "assets" / filename


class TrayApp:
    def __init__(self, config, on_open_callback=None):
        self.config = config
        self.on_open_callback = on_open_callback
        self.tray_icon = None
        self.running = False

    def on_open(self, icon=None, item=None):
        if self.on_open_callback:
            try:
                self.on_open_callback()
            except Exception as exc:
                logger.error(f"Failed to open window: {exc}")

    def on_quit(self, icon=None, item=None):
        self.running = False
        if icon:
            icon.stop()

    def _create_icon_image(self):
        for name in ("icon.png", "icon.ico"):
            asset = _resolve_asset_path(name)
            if asset.exists():
                try:
                    return Image.open(asset).convert("RGBA").resize((64, 64), Image.Resampling.LANCZOS)
                except Exception:
                    continue

        size = 64
        image = Image.new("RGBA", (size, size), color=(15, 23, 42, 0))
        draw = ImageDraw.Draw(image)
        draw.rounded_rectangle([2, 2, size - 2, size - 2], radius=14, fill=(15, 23, 42, 255))
        draw.rounded_rectangle([12, 12, 39, 23], radius=5, fill=(255, 255, 255, 255))
        draw.rounded_rectangle([12, 12, 23, 39], radius=5, fill=(255, 255, 255, 255))
        draw.rounded_rectangle([25, 41, 52, 52], radius=5, fill=(96, 165, 250, 255))
        draw.rounded_rectangle([41, 25, 52, 52], radius=5, fill=(96, 165, 250, 255))
        draw.polygon([(32, 25), (39, 32), (32, 39), (25, 32)], fill=(96, 165, 250, 255))
        return image

    def update_tooltip(self, status: str = "ready"):
        if self.tray_icon:
            self.tray_icon.title = f"{APP_NAME} ({status})"

    def start(self):
        if not PYSTRAY_AVAILABLE:
            return self._start_fallback()
        try:
            menu = pystray.Menu(
                pystray.MenuItem(f"Open {APP_NAME}", self.on_open),
                pystray.Menu.SEPARATOR,
                pystray.MenuItem("Quit", self.on_quit),
            )
            self.tray_icon = pystray.Icon(APP_NAME, self._create_icon_image(), APP_NAME, menu=menu)
            self.running = True
            self.update_tooltip("ready")
            threading.Thread(target=self.tray_icon.run_detached, daemon=True).start()
            return True
        except Exception as exc:
            logger.error(f"Failed to start tray icon: {exc}")
            return False

    def _start_fallback(self):
        pid_path = Path(f"{APP_NAME.lower()}_tray.pid")
        try:
            pid_path.write_text(str(os.getpid()))
        except Exception:
            pass
        self.running = True
        try:
            while self.running:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
        finally:
            if pid_path.exists():
                try:
                    pid_path.unlink()
                except Exception:
                    pass

    def stop(self):
        self.running = False
        if self.tray_icon:
            self.tray_icon.stop()
            self.tray_icon = None

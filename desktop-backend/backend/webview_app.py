import ctypes
import logging
import os
import sys
import time
import webbrowser
from typing import Callable, Optional
from urllib.parse import urlparse

import webview

from backend.constants import APP_NAME

logger = logging.getLogger(__name__)

_active_window: Optional[webview.Window] = None


def focus_app_window() -> bool:
    window = _active_window
    if not window:
        return False
    try:
        native = getattr(window, "native", None)
        if native is not None and hasattr(native, "WindowState"):
            if str(native.WindowState) == "Minimized":
                window.restore()
        if sys.platform == "win32" and native is not None and getattr(native, "Handle", None) is not None:
            hwnd = int(native.Handle.ToInt64())
            user32 = ctypes.windll.user32
            kernel32 = ctypes.windll.kernel32
            if user32.IsIconic(hwnd):
                user32.ShowWindow(hwnd, 9)
            fg_hwnd = user32.GetForegroundWindow()
            if fg_hwnd != hwnd:
                cur_tid = kernel32.GetCurrentThreadId()
                fg_tid = user32.GetWindowThreadProcessId(fg_hwnd, None) if fg_hwnd else 0
                target_tid = user32.GetWindowThreadProcessId(hwnd, None)
                attached_fg = False
                attached_target = False
                try:
                    if fg_tid and fg_tid != cur_tid:
                        attached_fg = bool(user32.AttachThreadInput(fg_tid, cur_tid, True))
                    if target_tid and target_tid != cur_tid:
                        attached_target = bool(user32.AttachThreadInput(target_tid, cur_tid, True))
                    user32.BringWindowToTop(hwnd)
                    user32.SetForegroundWindow(hwnd)
                finally:
                    if attached_fg:
                        user32.AttachThreadInput(fg_tid, cur_tid, False)
                    if attached_target:
                        user32.AttachThreadInput(target_tid, cur_tid, False)
            else:
                user32.BringWindowToTop(hwnd)
        return True
    except Exception as exc:
        logger.debug(f"Window focus unavailable: {exc}")
        return False


class WindowAPI:
    def __init__(self):
        self._window: Optional[webview.Window] = None
        self._maximized = False

    def attach(self, window: webview.Window):
        global _active_window
        self._window = window
        _active_window = window

    def minimize(self):
        if self._window:
            self._window.minimize()

    def toggle_maximize(self) -> bool:
        if not self._window:
            return False
        native = getattr(self._window, "native", None)
        if native is not None and hasattr(native, "WindowState"):
            is_max = str(native.WindowState) == "Maximized"
            if is_max:
                self._window.restore()
                self._maximized = False
            else:
                self._window.maximize()
                self._maximized = True
            return self._maximized
        if self._maximized:
            self._window.restore()
            self._maximized = False
        else:
            self._window.maximize()
            self._maximized = True
        return self._maximized

    def pick_folder(self, initial_dir: str = "") -> str:
        start_dir = initial_dir if initial_dir and os.path.isdir(initial_dir) else os.path.expanduser("~")
        if self._window:
            try:
                dialog_type = getattr(getattr(webview, "FileDialog", None), "FOLDER", None)
                if dialog_type is None:
                    dialog_type = getattr(webview, "FOLDER_DIALOG", 20)
                result = self._window.create_file_dialog(dialog_type, directory=start_dir)
                if result and len(result) > 0:
                    return str(result[0])
                return ""
            except Exception as exc:
                logger.debug(f"PyWebView folder dialog unavailable: {exc}")
        try:
            import tkinter as tk
            from tkinter import filedialog

            root = tk.Tk()
            root.withdraw()
            root.attributes("-topmost", True)
            chosen = filedialog.askdirectory(initialdir=start_dir)
            root.destroy()
            return str(chosen) if chosen else ""
        except Exception as exc:
            logger.debug(f"Tkinter folder dialog unavailable: {exc}")
            return ""

    def open_external_url(self, url: str) -> bool:
        try:
            parsed = urlparse(str(url).strip())
        except Exception:
            return False
        scheme = (parsed.scheme or "").lower()
        hostname = (parsed.hostname or "").lower()
        allowed = (scheme == "https" and bool(parsed.netloc)) or (
            scheme == "http" and hostname in ("127.0.0.1", "localhost")
        )
        if not allowed:
            logger.warning("Blocked disallowed external URL scheme or host")
            return False
        try:
            webbrowser.open(str(url).strip(), new=2)
            return True
        except Exception as exc:
            logger.warning(f"Failed to open external browser: {exc}")
            return False

    def focus_window(self) -> bool:
        return focus_app_window()

    def close(self):
        if self._window:
            self._window.destroy()


def _apply_windows_chrome(window: webview.Window):
    if sys.platform != "win32":
        return
    try:
        native = None
        for _ in range(30):
            native = getattr(window, "native", None)
            if native is not None and getattr(native, "Handle", None) is not None:
                break
            time.sleep(0.05)
        if native is None:
            return

        try:
            import clr

            clr.AddReference("System.Drawing")
            import System.Drawing as Drawing

            native.BackColor = Drawing.Color.Transparent
        except Exception:
            pass

        hwnd = int(native.Handle.ToInt64())

        class MARGINS(ctypes.Structure):
            _fields_ = [
                ("cxLeftWidth", ctypes.c_int),
                ("cxRightWidth", ctypes.c_int),
                ("cyTopHeight", ctypes.c_int),
                ("cyBottomHeight", ctypes.c_int),
            ]

        dwmapi = ctypes.windll.dwmapi
        margins = MARGINS(-1, -1, -1, -1)
        dwmapi.DwmExtendFrameIntoClientArea(hwnd, ctypes.byref(margins))

        corner_pref = ctypes.c_int(2)
        dwmapi.DwmSetWindowAttribute(
            hwnd,
            33,
            ctypes.byref(corner_pref),
            ctypes.sizeof(corner_pref),
        )

        for backdrop_type in (3, 2):
            backdrop = ctypes.c_int(backdrop_type)
            hr = dwmapi.DwmSetWindowAttribute(
                hwnd,
                38,
                ctypes.byref(backdrop),
                ctypes.sizeof(backdrop),
            )
            if hr == 0:
                break
    except Exception as exc:
        logger.debug(f"Windows DWM backdrop setup skipped: {exc}")


class WebViewApp:
    def __init__(
        self,
        api_url: str = "http://127.0.0.1:8765",
        title: str = APP_NAME,
        width: int = 1240,
        height: int = 780,
        resizable: bool = True,
        on_close: Optional[Callable[[], None]] = None,
    ):
        self.api_url = api_url
        self.title = title
        self.width = width
        self.height = height
        self.resizable = resizable
        self.on_close = on_close
        self.window_api = WindowAPI()
        self.window: Optional[webview.Window] = None

    def _handle_closed(self):
        global _active_window
        _active_window = None
        if self.on_close:
            self.on_close()

    def start(self, debug: bool = False):
        logger.info(f"Opening desktop window on: {self.api_url}")
        self.window = webview.create_window(
            self.title,
            self.api_url,
            js_api=self.window_api,
            width=self.width,
            height=self.height,
            min_size=(960, 600),
            resizable=self.resizable,
            frameless=True,
            transparent=True,
            easy_drag=False,
            shadow=True,
            text_select=True,
        )
        if self.window is not None:
            self.window_api.attach(self.window)
            self.window.events.closed += self._handle_closed

        webview.start(
            func=lambda: _apply_windows_chrome(self.window) if self.window else None,
            debug=debug,
        )
        logger.info("Desktop window closed")


def start_webview(
    api_url: str = "http://127.0.0.1:8765",
    title: str = APP_NAME,
    debug: bool = False,
    on_close: Optional[Callable[[], None]] = None,
):
    app = WebViewApp(api_url=api_url, title=title, on_close=on_close)
    app.start(debug=debug)

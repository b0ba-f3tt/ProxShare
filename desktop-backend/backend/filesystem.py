import base64
import ctypes
import io
import os
import shutil
import string
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import psutil
from PIL import Image, ImageOps, features

try:
    import cv2

    CV2_AVAILABLE = True
except ImportError:
    cv2 = None
    CV2_AVAILABLE = False

FILE_ATTRIBUTE_HIDDEN = 0x2
FILE_ATTRIBUTE_SYSTEM = 0x4
INVALID_FILE_ATTRIBUTES = 0xFFFFFFFF
MAX_FILE_BYTES = 50 * 1024 * 1024
MAX_SVG_BYTES = 2 * 1024 * 1024
IMAGE_EXTENSIONS = {".bmp", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico"}
SVG_EXTENSIONS = {".svg"}
VIDEO_EXTENSIONS = {".mp4", ".mkv", ".mov", ".webm", ".avi"}
WEBP_SUPPORTED = bool(features.check("webp"))

MIME_MAP = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".gif": "image/gif",
    ".ico": "image/x-icon",
    ".svg": "image/svg+xml",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".mkv": "video/x-matroska",
    ".avi": "video/x-msvideo",
}


class HiddenFileError(PermissionError):
    pass


def _win_has_hidden_or_system_attr(path: str) -> bool:
    if sys.platform != "win32":
        return False
    try:
        attrs = ctypes.windll.kernel32.GetFileAttributesW(str(path))
        if attrs == INVALID_FILE_ATTRIBUTES:
            return False
        return bool(attrs & (FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM))
    except Exception:
        return False


def is_hidden_or_dot_name(name: str) -> bool:
    return name.strip().startswith(".")


def assert_not_hidden_or_dot(path: str | Path) -> Path:
    raw = str(path).strip()
    if not raw or "\x00" in raw:
        raise ValueError("Invalid path")

    resolved = Path(os.path.abspath(raw))
    anchor = Path(resolved.anchor) if resolved.anchor else None
    parts = resolved.parts
    start_index = 1 if anchor and parts and parts[0] == resolved.anchor else 0

    current = anchor if anchor else Path("")
    for segment in parts[start_index:]:
        if segment.startswith("."):
            raise HiddenFileError(f"Access to hidden or dot path is forbidden: {segment}")
        current = current / segment if str(current) else Path(segment)
        if current.exists() and _win_has_hidden_or_system_attr(str(current)):
            raise HiddenFileError(f"Access to hidden or system path is forbidden: {segment}")

    return resolved


def is_entry_hidden(entry_path: Path) -> bool:
    if entry_path.name.startswith("."):
        return True
    return _win_has_hidden_or_system_attr(str(entry_path))


def _sanitize_single_name(name: str) -> str:
    clean = name.strip()
    if not clean or clean in (".", "..") or "\x00" in clean:
        raise ValueError("Invalid name")
    if "/" in clean or "\\" in clean or os.sep in clean:
        raise ValueError("Name cannot contain path separators")
    if clean.startswith("."):
        raise HiddenFileError("Hidden or dot names are forbidden")
    if any(ch in '<>:"|?*' for ch in clean):
        raise ValueError("Name contains invalid characters")
    return clean


def _target_dimensions(max_size: int, aspect: str) -> Tuple[int, int]:
    capped = max(32, min(int(max_size), 512))
    if aspect == "wide":
        return capped, max(20, int(round(capped * 10 / 16)))
    return capped, capped


def _encode_image(img: Image.Image) -> Tuple[bytes, str]:
    buf = io.BytesIO()
    if img.mode not in ("RGB", "RGBA"):
        img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
    if WEBP_SUPPORTED:
        img.save(buf, format="WEBP", quality=84, method=4)
        return buf.getvalue(), "image/webp"
    img.save(buf, format="PNG")
    return buf.getvalue(), "image/png"


def _fit_image(img: Image.Image, max_size: int, mode: str, aspect: str) -> Image.Image:
    target_w, target_h = _target_dimensions(max_size, aspect)
    if img.mode not in ("RGB", "RGBA"):
        img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
    if mode == "contain":
        copy = img.copy()
        copy.thumbnail((target_w, target_h), Image.Resampling.LANCZOS)
        return copy
    return ImageOps.fit(img, (target_w, target_h), method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))


def _extract_video_frame_cv2(path: Path) -> Optional[Image.Image]:
    if not CV2_AVAILABLE or cv2 is None:
        return None
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        cap.release()
        return None
    try:
        frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        target_frame = 0
        if frame_count > 1:
            one_sec = int(fps) if fps > 0 else int(frame_count * 0.1)
            target_frame = min(max(one_sec, int(frame_count * 0.1)), frame_count - 1)
        frame = None
        if target_frame > 0:
            cap.set(cv2.CAP_PROP_POS_FRAMES, target_frame)
            ok, candidate = cap.read()
            if ok and candidate is not None:
                frame = candidate
        if frame is None:
            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
            ok, candidate = cap.read()
            if ok and candidate is not None:
                frame = candidate
        if frame is None:
            return None
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        return Image.fromarray(rgb)
    except Exception:
        return None
    finally:
        cap.release()


def _extract_video_frame_ffmpeg(path: Path) -> Optional[Image.Image]:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        return None
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    for seek in ("00:00:01", "00:00:00"):
        tmp_path = None
        try:
            fd, tmp_path = tempfile.mkstemp(suffix=".jpg")
            os.close(fd)
            proc = subprocess.run(
                [
                    ffmpeg_bin,
                    "-y",
                    "-ss",
                    seek,
                    "-i",
                    str(path),
                    "-frames:v",
                    "1",
                    "-q:v",
                    "3",
                    tmp_path,
                ],
                capture_output=True,
                timeout=8,
                creationflags=creationflags,
            )
            if proc.returncode == 0 and os.path.getsize(tmp_path) > 0:
                with Image.open(tmp_path) as frame:
                    return frame.convert("RGB")
        except Exception:
            continue
        finally:
            if tmp_path and os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass
    return None


class FileSystemEngine:
    def __init__(self, default_receive_dir: Optional[str] = None):
        if default_receive_dir:
            self.default_receive_dir = os.path.abspath(default_receive_dir)
        else:
            self.default_receive_dir = str(Path.home() / "Downloads" / "ProxShare")

    def set_default_receive_dir(self, path: str) -> str:
        resolved = assert_not_hidden_or_dot(path)
        os.makedirs(resolved, exist_ok=True)
        self.default_receive_dir = str(resolved)
        return self.default_receive_dir

    def _list_drives(self) -> List[Dict]:
        drives: List[Dict] = []
        seen = set()
        if sys.platform == "win32":
            for letter in string.ascii_uppercase:
                drive = f"{letter}:\\"
                if os.path.exists(drive):
                    drives.append({"name": f"{letter}:", "path": drive, "kind": "drive"})
                    seen.add(drive.lower())
        else:
            drives.append({"name": "Root", "path": "/", "kind": "drive"})
            seen.add("/")

        try:
            for part in psutil.disk_partitions(all=False):
                mp = part.mountpoint
                if mp and mp.lower() not in seen and os.path.exists(mp):
                    label = mp.rstrip("\\/") or mp
                    drives.append({"name": label, "path": mp, "kind": "drive"})
                    seen.add(mp.lower())
        except Exception:
            pass
        return drives

    def list_roots(self) -> List[Dict]:
        roots: List[Dict] = []
        seen = set()

        def add_quick(name: str, path: Path | str, kind: str = "folder"):
            raw = os.path.abspath(str(path))
            key = raw.lower()
            if key in seen:
                return
            try:
                checked = assert_not_hidden_or_dot(raw)
                if checked.exists() and checked.is_dir():
                    roots.append({"name": name, "path": str(checked), "kind": kind})
                    seen.add(key)
            except HiddenFileError:
                return

        home = Path.home()
        if os.path.exists(self.default_receive_dir):
            add_quick("Receive", self.default_receive_dir, "receive")
        add_quick("Home", home, "home")
        add_quick("Desktop", home / "Desktop", "folder")
        add_quick("Downloads", home / "Downloads", "folder")
        add_quick("Documents", home / "Documents", "folder")

        for drive in self._list_drives():
            key = drive["path"].lower()
            if key not in seen:
                roots.append(drive)
                seen.add(key)

        return roots

    def list_dir(self, path: str = "") -> Dict:
        target_raw = path.strip() if path else str(Path.home())
        target = assert_not_hidden_or_dot(target_raw)
        if not target.exists():
            raise FileNotFoundError(f"Directory not found: {target}")
        if not target.is_dir():
            raise ValueError(f"Path is not a directory: {target}")

        items: List[Dict] = []
        try:
            entries = list(os.scandir(target))
        except PermissionError as exc:
            raise PermissionError(f"Permission denied: {target}") from exc

        for entry in entries:
            if entry.name.startswith("proxshare_in_") and entry.name.endswith(".part"):
                continue
            entry_path = Path(entry.path)
            if is_entry_hidden(entry_path):
                continue
            try:
                stat = entry.stat(follow_symlinks=False)
                is_dir = entry.is_dir(follow_symlinks=False)
                items.append(
                    {
                        "name": entry.name,
                        "path": str(entry_path),
                        "type": "folder" if is_dir else "file",
                        "size": 0 if is_dir else stat.st_size,
                        "modifiedAt": int(stat.st_mtime * 1000),
                    }
                )
            except OSError:
                continue

        items.sort(key=lambda item: (0 if item["type"] == "folder" else 1, item["name"].lower()))
        return {"path": str(target), "items": items}

    def stat(self, path: str) -> Dict:
        target = assert_not_hidden_or_dot(path)
        if not target.exists():
            raise FileNotFoundError(f"Path not found: {target}")
        st = target.stat()
        is_dir = target.is_dir()
        return {
            "name": target.name,
            "path": str(target),
            "type": "folder" if is_dir else "file",
            "size": 0 if is_dir else st.st_size,
            "modifiedAt": int(st.st_mtime * 1000),
        }

    def mkdir(self, parent_dir: str, folder_name: str) -> Dict:
        base = assert_not_hidden_or_dot(parent_dir)
        clean = _sanitize_single_name(folder_name)
        new_path = base / clean
        if new_path.exists() and _win_has_hidden_or_system_attr(str(new_path)):
            raise HiddenFileError("Target folder is hidden")
        os.makedirs(new_path, exist_ok=True)
        return {"created": str(new_path), "name": clean}

    def delete(self, path: str) -> Dict:
        target = assert_not_hidden_or_dot(path)
        if target == target.parent:
            raise ValueError("Cannot delete a drive root")
        if str(target).lower() == str(Path.home().resolve()).lower():
            raise ValueError("Cannot delete user home directory")
        if not target.exists():
            raise FileNotFoundError(f"Path not found: {target}")
        if target.is_dir():
            shutil.rmtree(target)
        else:
            os.remove(target)
        return {"deleted": str(target)}

    def rename(self, old_path: str, new_name: str) -> Dict:
        source = assert_not_hidden_or_dot(old_path)
        if not source.exists():
            raise FileNotFoundError(f"Path not found: {source}")
        if source == source.parent:
            raise ValueError("Cannot rename a drive root")
        clean = _sanitize_single_name(new_name)
        dest = source.parent / clean
        assert_not_hidden_or_dot(dest)
        if dest.exists():
            raise ValueError(f"Destination already exists: {clean}")
        source.rename(dest)
        return {"old_path": str(source), "new_path": str(dest), "name": clean}

    def read_file(self, file_path: str) -> Dict:
        target = assert_not_hidden_or_dot(file_path)
        if not target.is_file():
            raise FileNotFoundError(f"File not found: {target}")
        size = target.stat().st_size
        if size > MAX_FILE_BYTES:
            raise ValueError("File exceeds 50 MB direct transfer limit")
        with open(target, "rb") as f:
            raw = f.read()
        return {
            "filename": target.name,
            "path": str(target),
            "content_b64": base64.b64encode(raw).decode("ascii"),
            "size": len(raw),
        }

    def write_file(self, target_dir: str, filename: str, content_b64: str) -> Dict:
        base_raw = target_dir.strip() if target_dir else self.default_receive_dir
        dest_dir = assert_not_hidden_or_dot(base_raw)
        clean_name = _sanitize_single_name(filename)
        os.makedirs(dest_dir, exist_ok=True)
        dest_path = dest_dir / clean_name
        if dest_path.exists() and _win_has_hidden_or_system_attr(str(dest_path)):
            raise HiddenFileError("Cannot overwrite hidden or system file")
        raw = base64.b64decode(content_b64)
        with open(dest_path, "wb") as f:
            f.write(raw)
        return {"saved": str(dest_path), "filename": clean_name, "size": len(raw)}

    def thumbnail(
        self,
        file_path: str,
        max_size: int = 240,
        mode: str = "cover",
        aspect: str = "square",
    ) -> Dict:
        target = assert_not_hidden_or_dot(file_path)
        if not target.is_file():
            raise FileNotFoundError(f"File not found: {target}")
        ext = target.suffix.lower()

        if ext in SVG_EXTENSIONS:
            size = target.stat().st_size
            if size > MAX_SVG_BYTES:
                raise ValueError("SVG exceeds preview size limit")
            with open(target, "rb") as f:
                raw = f.read()
            return {
                "content_b64": base64.b64encode(raw).decode("ascii"),
                "mime": "image/svg+xml",
                "media_kind": "image",
            }

        if ext in IMAGE_EXTENSIONS:
            with Image.open(target) as opened:
                transposed = ImageOps.exif_transpose(opened)
                fitted = _fit_image(transposed, max_size=max_size, mode=mode, aspect=aspect)
                raw, mime = _encode_image(fitted)
                return {
                    "content_b64": base64.b64encode(raw).decode("ascii"),
                    "mime": mime,
                    "media_kind": "image",
                    "width": transposed.width,
                    "height": transposed.height,
                }

        if ext in VIDEO_EXTENSIONS:
            frame = _extract_video_frame_cv2(target)
            if frame is None:
                frame = _extract_video_frame_ffmpeg(target)
            if frame is None:
                raise ValueError("Video thumbnail unavailable")
            fitted = _fit_image(frame, max_size=max_size, mode=mode, aspect=aspect)
            raw, mime = _encode_image(fitted)
            return {
                "content_b64": base64.b64encode(raw).decode("ascii"),
                "mime": mime,
                "media_kind": "video",
                "width": frame.width,
                "height": frame.height,
            }

        raise ValueError("Unsupported preview format")

    def media_preview(self, file_path: str) -> Dict:
        target = assert_not_hidden_or_dot(file_path)
        if not target.is_file():
            raise FileNotFoundError(f"File not found: {target}")
        ext = target.suffix.lower()
        if ext not in IMAGE_EXTENSIONS and ext not in SVG_EXTENSIONS and ext not in VIDEO_EXTENSIONS:
            raise ValueError("Unsupported preview format")
        size = target.stat().st_size
        limit = MAX_SVG_BYTES if ext in SVG_EXTENSIONS else MAX_FILE_BYTES
        if size > limit:
            raise ValueError("File exceeds preview limit")

        width = 0
        height = 0
        if ext in IMAGE_EXTENSIONS:
            try:
                with Image.open(target) as opened:
                    transposed = ImageOps.exif_transpose(opened)
                    width, height = transposed.size
            except Exception:
                pass
        elif ext in VIDEO_EXTENSIONS and CV2_AVAILABLE and cv2 is not None:
            cap = cv2.VideoCapture(str(target))
            try:
                if cap.isOpened():
                    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
                    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
            finally:
                cap.release()

        with open(target, "rb") as f:
            raw = f.read()

        return {
            "content_b64": base64.b64encode(raw).decode("ascii"),
            "mime": MIME_MAP.get(ext, "application/octet-stream"),
            "size": len(raw),
            "filename": target.name,
            "width": width,
            "height": height,
        }

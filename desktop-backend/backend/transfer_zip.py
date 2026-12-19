import os
import shutil
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from backend.constants import LARGE_FILE_ZIP_THRESHOLD_BYTES
from backend.filesystem import HiddenFileError, assert_not_hidden_or_dot, is_entry_hidden

INCOMPRESSIBLE_EXTENSIONS = {
    ".mp4",
    ".mkv",
    ".mov",
    ".webm",
    ".avi",
    ".zip",
    ".rar",
    ".7z",
    ".gz",
    ".bz2",
    ".xz",
    ".jpg",
    ".jpeg",
    ".png",
    ".webp",
    ".gif",
    ".mp3",
    ".aac",
    ".m4a",
    ".ogg",
    ".flac",
    ".pdf",
    ".docx",
    ".xlsx",
    ".pptx",
}


def get_zip_threshold_bytes(config=None) -> int:
    env_val = os.environ.get("PROXSHARE_ZIP_THRESHOLD_BYTES", "").strip()
    if env_val.isdigit() and int(env_val) > 0:
        return int(env_val)
    if config is not None:
        cfg_val = config.get("zip_threshold_bytes", 0)
        try:
            parsed = int(cfg_val)
            if parsed > 0:
                return parsed
        except (TypeError, ValueError):
            pass
    return LARGE_FILE_ZIP_THRESHOLD_BYTES


def choose_zip_method(filename: str) -> Tuple[int, int]:
    ext = os.path.splitext(filename)[1].lower()
    if ext in INCOMPRESSIBLE_EXTENSIONS:
        return zipfile.ZIP_STORED, 0
    return zipfile.ZIP_DEFLATED, 6


def default_archive_name(prefix: str = "ProxShare") -> str:
    stamp = datetime.now().strftime("%Y-%m-%d_%H%M")
    return f"{prefix}_{stamp}.zip"


def sanitize_archive_name(raw_name: Optional[str]) -> str:
    candidate = (raw_name or "").strip()
    if not candidate:
        return default_archive_name()
    candidate = os.path.basename(candidate.replace("\\", "/"))
    if candidate.startswith("."):
        raise HiddenFileError("Archive name cannot start with a dot")
    cleaned = "".join("_" if ch in '<>:"/\\|?*\x00' else ch for ch in candidate).strip(" .")
    if not cleaned:
        return default_archive_name()
    if not cleaned.lower().endswith(".zip"):
        cleaned = f"{cleaned}.zip"
    return cleaned


def _collect_safe_entries(paths: List[str], include_root_folder: bool = True) -> Tuple[List[Tuple[Path, str]], int]:
    entries: List[Tuple[Path, str]] = []
    skipped_hidden = 0

    for raw in paths:
        target = assert_not_hidden_or_dot(raw)
        if not target.exists():
            raise FileNotFoundError(f"Path not found: {target}")

        if target.is_file():
            entries.append((target, target.name))
            continue

        if target.is_dir():
            base = target.parent if include_root_folder else target
            for current_root, dirnames, filenames in os.walk(target):
                root_path = Path(current_root)
                kept_dirs = []
                for dname in sorted(dirnames, key=str.lower):
                    dpath = root_path / dname
                    if is_entry_hidden(dpath):
                        skipped_hidden += 1
                    else:
                        kept_dirs.append(dname)
                dirnames[:] = kept_dirs

                for fname in sorted(filenames, key=str.lower):
                    fpath = root_path / fname
                    if is_entry_hidden(fpath):
                        skipped_hidden += 1
                        continue
                    arcname = str(fpath.relative_to(base)).replace("\\", "/")
                    entries.append((fpath, arcname))

    return entries, skipped_hidden


def create_bundle_zip(
    paths: List[str],
    archive_path: str,
    include_root_folder: bool = True,
) -> Dict:
    entries, skipped_hidden = _collect_safe_entries(paths, include_root_folder=include_root_folder)
    original_size = 0
    deflated_count = 0
    stored_count = 0

    with zipfile.ZipFile(archive_path, mode="w", compresslevel=6, allowZip64=True) as zf:
        for file_path, arcname in entries:
            method, _ = choose_zip_method(file_path.name)
            if method == zipfile.ZIP_DEFLATED:
                deflated_count += 1
                info = zipfile.ZipInfo.from_file(file_path, arcname=arcname)
                info.compress_type = zipfile.ZIP_DEFLATED
                with open(file_path, "rb") as src, zf.open(info, mode="w", force_zip64=True) as dst:
                    shutil.copyfileobj(src, dst, length=1024 * 1024)
            else:
                stored_count += 1
                zf.write(file_path, arcname=arcname, compress_type=zipfile.ZIP_STORED)
            try:
                original_size += file_path.stat().st_size
            except OSError:
                pass

    compressed_size = os.path.getsize(archive_path) if os.path.exists(archive_path) else 0
    ratio_saved = 0.0
    if original_size > 0 and compressed_size < original_size:
        ratio_saved = round(((original_size - compressed_size) / original_size) * 100.0, 1)

    if deflated_count > 0 and stored_count > 0:
        compression_mode = "mixed"
    elif deflated_count > 0:
        compression_mode = "deflated"
    else:
        compression_mode = "stored"

    return {
        "archive_path": archive_path,
        "original_size": original_size,
        "compressed_size": compressed_size,
        "ratio_saved": ratio_saved,
        "file_count": len(entries),
        "skipped_hidden": skipped_hidden,
        "compression_mode": compression_mode,
    }


def _validate_zip_member(member_name: str, target_dir: Path) -> Optional[Path]:
    normalized = member_name.replace("\\", "/")
    if not normalized or normalized.startswith("/") or normalized.startswith("\\"):
        return None
    if ":" in normalized.split("/", 1)[0]:
        return None
    parts = [p for p in normalized.split("/") if p not in ("", ".")]
    if not parts:
        return None
    if any(p == ".." or p.startswith(".") for p in parts):
        return None
    dest = (target_dir / Path(*parts)).resolve()
    try:
        dest.relative_to(target_dir.resolve())
    except ValueError:
        return None
    return dest


def safe_extract_zip(zip_path: str, target_dir: str) -> List[str]:
    base = assert_not_hidden_or_dot(target_dir)
    os.makedirs(base, exist_ok=True)
    extracted: List[str] = []

    with zipfile.ZipFile(zip_path, mode="r") as zf:
        for info in zf.infolist():
            dest = _validate_zip_member(info.filename, base)
            if dest is None:
                continue
            if info.is_dir():
                os.makedirs(dest, exist_ok=True)
                continue
            os.makedirs(dest.parent, exist_ok=True)
            with zf.open(info, mode="r") as src, open(dest, "wb") as dst:
                shutil.copyfileobj(src, dst, length=1024 * 1024)
            extracted.append(str(dest))

    return extracted

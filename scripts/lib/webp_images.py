"""Shared WebP encoding helpers for scripts/convert-book-images.py and
scripts/convert-pet-images.py (Pillow only, no other dependency)."""

from __future__ import annotations

import os
from pathlib import Path

from PIL import Image


def encode_webp(image: Image.Image, target: Path, quality: int, lossless: bool = False, method: int = 6) -> None:
    """Write `image` to `target` atomically. Alpha, when present, is always kept losslessly."""
    if image.mode not in ("RGB", "RGBA", "L", "LA"):
        image = image.convert("RGBA" if "A" in image.getbands() else "RGB")
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(target.suffix + ".tmp")
    if lossless:
        image.save(tmp, "WEBP", lossless=True, quality=100, method=method)
    else:
        image.save(tmp, "WEBP", quality=quality, alpha_quality=100, method=method)
    os.replace(tmp, target)


def is_up_to_date(source: Path, target: Path) -> bool:
    """True when `target` is newer than `source` and has the same pixel size."""
    if not target.exists() or target.stat().st_mtime < source.stat().st_mtime:
        return False
    with Image.open(source) as a, Image.open(target) as b:
        return a.size == b.size


def convert_file(source: Path, target: Path, quality: int, lossless: bool, method: int, force: bool) -> str:
    """Encode one file, then fully decode the result and check its size and alpha. Returns 'done' or 'skip'."""
    if not force and is_up_to_date(source, target):
        return "skip"
    with Image.open(source) as image:
        image.load()
        size = image.size
        has_alpha = "A" in image.getbands() or "transparency" in image.info
        encode_webp(image, target, quality, lossless, method)
    with Image.open(target) as written:
        written.load()  # a truncated file fails here
        problem = None
        if written.size != size:
            problem = f"wrote {written.size}, source is {size}"
        elif has_alpha and "A" not in written.getbands():
            problem = "lost its alpha channel"
    if problem:
        target.unlink(missing_ok=True)
        raise RuntimeError(f"{target}: {problem}")
    return "done"

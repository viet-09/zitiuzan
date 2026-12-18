#!/usr/bin/env python3
"""Convert the book page scans (PNG strips) to WebP and point the manifests at them.

The scans under data/book/images/** are grayscale Japanese text with tiny furigana.
Lossy WebP at quality 85 (method 6) was chosen after comparing q70–q95 and lossless on
20 representative strips: at 6x zoom q85 is indistinguishable from the PNG on 7px
furigana, while q80 and below start to mottle glyph strokes. Lossless only halves
the size; q85 brings it to ~21% of the PNG.

What it does, for every PNG under --input:
  * writes <name>.webp next to it (or under --output with the same relative path),
    skipping outputs that are newer than their source and have the same dimensions;
  * decodes the result and fails if its dimensions differ from the source.
With --manifests it then rewrites data/book/*.images.json: every "src" ending in .png
whose .webp exists becomes .webp, and every entry gets "width"/"height" read from the
image file it points at (the book viewer uses them to reserve space before decoding).

It never deletes the PNGs; remove them with `git rm` once the references are switched.

Usage:
  python3 scripts/convert-book-images.py                       # convert + update manifests
  python3 scripts/convert-book-images.py --quality 90 --jobs 4
  python3 scripts/convert-book-images.py --lossless
  python3 scripts/convert-book-images.py --manifests-only      # only refresh src/width/height
  python3 scripts/convert-book-images.py --check               # exit 1 if anything is stale
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BOOK_DIR = ROOT / "data" / "book"
DEFAULT_INPUT = BOOK_DIR / "images"
DEFAULT_QUALITY = 85
DEFAULT_METHOD = 6


def encode_webp(image: Image.Image, target: Path, quality: int, lossless: bool, method: int) -> None:
    """Shared encoder settings, also used by scripts/extract_lesson_images.py."""
    if image.mode not in ("RGB", "RGBA", "L", "LA"):
        image = image.convert("RGBA" if "A" in image.getbands() else "RGB")
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(target.suffix + ".tmp")
    if lossless:
        image.save(tmp, "WEBP", lossless=True, quality=100, method=method)
    else:
        image.save(tmp, "WEBP", quality=quality, method=method)
    os.replace(tmp, target)


def output_for(source: Path, input_dir: Path, output_dir: Path) -> Path:
    return (output_dir / source.relative_to(input_dir)).with_suffix(".webp")


def is_up_to_date(source: Path, target: Path) -> bool:
    if not target.exists() or target.stat().st_mtime < source.stat().st_mtime:
        return False
    with Image.open(source) as a, Image.open(target) as b:
        return a.size == b.size


def convert_one(job: tuple[str, str, int, bool, int, bool]) -> tuple[str, str, int, int]:
    source_s, target_s, quality, lossless, method, force = job
    source, target = Path(source_s), Path(target_s)
    if not force and is_up_to_date(source, target):
        return ("skip", target_s, source.stat().st_size, target.stat().st_size)
    with Image.open(source) as image:
        image.load()
        size = image.size
        encode_webp(image, target, quality, lossless, method)
    with Image.open(target) as written:
        written.load()  # full decode: a truncated file fails here
        if written.size != size:
            target.unlink(missing_ok=True)
            raise RuntimeError(f"{target}: wrote {written.size}, source is {size}")
    return ("done", target_s, source.stat().st_size, target.stat().st_size)


def stale(input_dir: Path, output_dir: Path) -> list[Path]:
    return [p for p in sorted(input_dir.rglob("*.png")) if not is_up_to_date(p, output_for(p, input_dir, output_dir))]


def update_manifests(book_dir: Path, check: bool = False) -> int:
    """Point *.images.json at .webp files and record each image's width/height."""
    changed_files = 0
    problems = 0
    for manifest_path in sorted(book_dir.glob("*.images.json")):
        text = manifest_path.read_text(encoding="utf-8")
        data = json.loads(text)
        for entries in data.values():
            for entry in entries if isinstance(entries, list) else []:
                src = entry.get("src")
                if not isinstance(src, str):
                    continue
                if src.endswith(".png") and (book_dir / src).with_suffix(".webp").exists():
                    entry["src"] = src = src[:-4] + ".webp"
                file = book_dir / src
                if not file.exists():
                    print(f"missing image: {manifest_path.name}: {src}", file=sys.stderr)
                    problems += 1
                    continue
                with Image.open(file) as image:
                    entry["width"], entry["height"] = image.size
        updated = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
        if updated != text:
            changed_files += 1
            if check:
                print(f"stale manifest: {manifest_path.relative_to(ROOT)}", file=sys.stderr)
            else:
                manifest_path.write_text(updated, encoding="utf-8")
                print(f"updated {manifest_path.relative_to(ROOT)}")
    return problems + (changed_files if check else 0)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT, help="directory of PNG scans (recursive)")
    parser.add_argument("--output", type=Path, help="output directory (default: next to each PNG)")
    parser.add_argument("--quality", type=int, default=DEFAULT_QUALITY, help="lossy quality 0-100 (default 85)")
    parser.add_argument("--lossless", action="store_true", help="lossless WebP instead of lossy")
    parser.add_argument("--method", type=int, default=DEFAULT_METHOD, help="encoder effort 0-6 (default 6)")
    parser.add_argument("--jobs", type=int, default=os.cpu_count() or 1)
    parser.add_argument("--force", action="store_true", help="re-encode even if the WebP is up to date")
    parser.add_argument("--manifests", dest="manifests", action="store_true", default=True,
                        help="update data/book/*.images.json afterwards (default)")
    parser.add_argument("--no-manifests", dest="manifests", action="store_false")
    parser.add_argument("--manifests-only", action="store_true", help="skip conversion, only update manifests")
    parser.add_argument("--check", action="store_true", help="report stale outputs/manifests without writing")
    args = parser.parse_args()

    input_dir = args.input.resolve()
    output_dir = (args.output or args.input).resolve()

    if args.check:
        pending = stale(input_dir, output_dir) if input_dir.exists() else []
        for path in pending:
            print(f"stale: {path.relative_to(ROOT)}", file=sys.stderr)
        return 1 if pending or update_manifests(BOOK_DIR, check=True) else 0

    if not args.manifests_only:
        sources = sorted(input_dir.rglob("*.png")) if input_dir.exists() else []
        jobs = [(str(p), str(output_for(p, input_dir, output_dir)), args.quality, args.lossless, args.method, args.force)
                for p in sources]
        before = after = converted = 0
        with ProcessPoolExecutor(max_workers=max(1, args.jobs)) as pool:
            for status, target, src_bytes, out_bytes in pool.map(convert_one, jobs, chunksize=8):
                before += src_bytes
                after += out_bytes
                converted += status == "done"
        print(f"{len(jobs)} PNG(s), {converted} converted, {len(jobs) - converted} up to date; "
              f"{before / 1e6:.1f} MB -> {after / 1e6:.1f} MB")

    if args.manifests:
        return 1 if update_manifests(BOOK_DIR) else 0
    return 0


if __name__ == "__main__":
    sys.exit(main())

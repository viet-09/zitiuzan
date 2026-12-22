#!/usr/bin/env python3
"""Encode the pet art the app shows as WebP, from the PNG masters in assets/pets/src.

  assets/pets/src/<pet>-motion-atlas.png  ->  assets/pets/<pet>-motion-atlas.webp
  assets/pets/src/skins/<skin>.png         ->  assets/pets/skins/<skin>.webp

The PNG masters stay in the repo because the build scripts and tests work on exact
pixels (scripts/lib/png.mjs cannot decode WebP); they are never deployed. The concept
sheets (*-motion-sprites.png) are build inputs only and get no WebP.

Settings: lossy quality 90, method 6, lossless alpha. The sprites are drawn at 320px
cells and shown at <=121 CSS px with `image-rendering: pixelated`; at that size q90
cannot be told apart from the PNG, and the alpha edges are bit-exact. It brings the
42 files from 57 MB to ~11 MB (lossless WebP would only get to ~35 MB).

Usage:
  python3 scripts/convert-pet-images.py            # convert what is stale
  python3 scripts/convert-pet-images.py --force
  python3 scripts/convert-pet-images.py --check    # exit 1 if a WebP is missing or stale
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "lib"))
from webp_images import convert_file, is_up_to_date  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PETS = ROOT / "assets" / "pets"
SRC = PETS / "src"
QUALITY = 90
# v74: the two shell atlases encode at q86 (alpha still lossless, visible-pixel PSNR 30.8/35.8 dB vs the
# PNG master on visible pixels; side-by-side at full size showed no visible
# difference, and sprites render at <=121 CSS px) to keep the app-shell budget.
ATLAS_QUALITY = 86
METHOD = 6


def pairs() -> list[tuple[Path, Path]]:
    atlases = sorted(SRC.glob("*-motion-atlas.png"))
    skins = sorted((SRC / "skins").glob("*.png"))
    return [(source, (PETS / source.relative_to(SRC)).with_suffix(".webp")) for source in atlases + skins]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--quality", type=int, default=QUALITY)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()

    jobs = pairs()
    if args.check:
        stale = [target for source, target in jobs if not is_up_to_date(source, target)]
        for target in stale:
            print(f"stale: {target.relative_to(ROOT)}", file=sys.stderr)
        return 1 if stale else 0

    before = after = converted = 0
    for source, target in jobs:
        quality = ATLAS_QUALITY if source.name.endswith("-motion-atlas.png") and args.quality == QUALITY else args.quality
        converted += convert_file(source, target, quality, False, METHOD, args.force) == "done"
        before += source.stat().st_size
        after += target.stat().st_size
    print(f"{len(jobs)} pet image(s), {converted} converted; {before / 1e6:.1f} MB -> {after / 1e6:.1f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main())

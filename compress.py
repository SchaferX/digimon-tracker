"""Shrinks newly downloaded card pictures in images/. Runs after update.mjs.

Needs Python with Pillow (pip install pillow). Without it the pictures simply stay larger.
Each finished picture carries a hidden tag, so it is never compressed twice.
"""
import io
import os
import sys
from pathlib import Path

try:
    from PIL import Image
except ImportError:
    print("Pictures were not compressed: Pillow is not installed. The site still works.")
    sys.exit(0)

WIDTH, QUALITY = 430, 80
TAG = b"dcg-tracker:q80"

count = before = after = failed = 0
for path in sorted((Path(__file__).parent / "images").glob("*.webp")):
    if path.name.startswith("pack-"):
        continue
    try:
        with Image.open(path) as image:
            if image.info.get("xmp") == TAG:
                continue
            picture = image.convert("RGB")
        if picture.width > WIDTH:
            picture = picture.resize((WIDTH, round(picture.height * WIDTH / picture.width)), Image.LANCZOS)
        out = io.BytesIO()
        picture.save(out, "WEBP", quality=QUALITY, method=6, xmp=TAG)
        size = path.stat().st_size
        temp = path.with_suffix(".tmp")
        temp.write_bytes(out.getvalue())
        os.replace(temp, path)
        count, before, after = count + 1, before + size, after + out.tell()
    except Exception as error:  # one bad picture must not stop the rest
        failed += 1
        print(f"  ! could not compress {path.name}: {error}")

if count:
    print(f"{count} picture(s) compressed, {before / 1e6:.1f} MB to {after / 1e6:.1f} MB.")
sys.exit(1 if failed else 0)

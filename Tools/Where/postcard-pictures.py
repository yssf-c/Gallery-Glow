#!/usr/bin/env python3
"""Make the pictures for the postcards from the 4K artwork.

    python3 Tools/Where/postcard-pictures.py FOLDER SAMPLE

A person can stand anywhere, so every painting has to be sharp enough for a close
look. WebP at 2880 pixels shows more than the app's 1920-pixel JPEG and is smaller.
Needs Pillow. Nothing is enlarged.
"""
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
WIDEST = 2880


def artwork(name):
    return Image.open(ROOT / 'Gallery Glow/Artworks' / f'{name.replace("/", "_")}.jpg').convert('RGB')


def main():
    target, sample = Path(sys.argv[1]).resolve(), json.loads(sys.argv[2])
    if target.is_relative_to(ROOT / 'docs'):
        raise SystemExit('Keep these pictures outside the public website.')
    target.mkdir(parents=True, exist_ok=True)
    cases = json.loads((ROOT / 'Gallery Glow/Cases.json').read_text())['cases']
    names = sorted({name for case in cases for name in [case['painting'], *case['suspects']]})

    def make(work):
        index, name = work
        art = artwork(name)
        if name == sample['painting']:
            x, y, r = sample['x'] * art.width, sample['y'] * art.height, sample['r'] * art.width
            piece = art.crop([round(value) for value in (x - r, y - r, x + r, y + r)])
            piece.resize((min(560, piece.width),) * 2, Image.Resampling.LANCZOS).save(target / 'sample.webp', quality=82, method=4)
        if art.width > WIDEST:
            art = art.resize((WIDEST, round(art.height * WIDEST / art.width)), Image.Resampling.LANCZOS)
        art.save(target / f'{index}.webp', quality=66, method=4)
        return name, {'file': f'{index}.webp', 'width': art.width, 'height': art.height}

    # Two at a time keeps the memory for the full-size pictures small.
    with ThreadPoolExecutor(2) as pool:
        fine = dict(pool.map(make, enumerate(names)))
    (target / 'pictures.json').write_text(json.dumps({'fine': fine}))


if __name__ == '__main__':
    main()

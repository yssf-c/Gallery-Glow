#!/usr/bin/env python3
"""Cut every detail in Cases.json out of the 4K artwork, for the take-home edition.

    python3 Tools/Where/pieces.py FOLDER

Needs Pillow. The crops are never enlarged, and they stay out of docs/ because the
website only shows pictures that are already public.
"""
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
LARGEST = 640


def cut(work, target):
    name, cases = work
    with Image.open(ROOT / 'Gallery Glow/Artworks' / f'{name.replace("/", "_")}.jpg') as opened:
        art = opened.convert('RGB')
    for case in cases:
        x, y, r = case['x'] * art.width, case['y'] * art.height, case['r'] * art.width
        box = [round(value) for value in (x - r, y - r, x + r, y + r)]
        if box[0] < 0 or box[1] < 0 or box[2] > art.width or box[3] > art.height:
            raise SystemExit(f'{case["id"]} runs off the painting')
        piece = art.crop(box)
        if piece.width > LARGEST:
            piece = piece.resize((LARGEST, LARGEST), Image.Resampling.LANCZOS)
        piece.save(target / f'{case["id"]}.jpg', quality=90, optimize=True)


def main():
    target = Path(sys.argv[1]).resolve()
    if target.is_relative_to(ROOT / 'docs'):
        raise SystemExit('Keep these crops outside the public website.')
    target.mkdir(parents=True, exist_ok=True)
    works = {}
    for case in json.loads((ROOT / 'Gallery Glow/Cases.json').read_text())['cases']:
        works.setdefault(case['painting'], []).append(case)
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(lambda work: cut(work, target), works.items()))
    print(f'Cut {sum(map(len, works.values()))} details from {len(works)} paintings.')


if __name__ == '__main__':
    main()

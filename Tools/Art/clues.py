#!/usr/bin/env python3
"""Run after changing Cases.json or a painting. Needs Pillow and libjpeg-turbo's jpegtran."""
import argparse
import io
import json
import math
from pathlib import Path
import subprocess

from PIL import Image

APP = Path(__file__).resolve().parents[2] / 'Gallery Glow'
CLUES = APP / 'Clues'


def pieces():
    for case in json.loads((APP / 'Cases.json').read_text())['cases']:
        master = APP / 'Artworks' / (case['painting'].replace('/', '_') + '.jpg')
        with Image.open(master) as image:
            w, h = image.size
        r = case['r'] * w
        x, y = case['x'] * w - r, case['y'] * h - r
        box = math.floor(x), math.floor(y), math.ceil(x + 2 * r), math.ceil(y + 2 * r)
        # Start on a whole JPEG block even for 4:2:0. Leave a block around
        # the visible crop so chroma interpolation sees its original neighbors.
        left, top = [max(0, (v // 16 - 1) * 16) for v in box[:2]]
        local = box[0] - left, box[1] - top, box[2] - left, box[3] - top
        yield master, CLUES / ('Clue-' + case['id'] + '.jpg'), box, local


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    if not args.check:
        CLUES.mkdir(exist_ok=True)
    expected = set()
    for master, path, box, local in pieces():
        expected.add(path)
        if args.check:
            data = path.read_bytes()
        else:
            left, top = box[0] - local[0], box[1] - local[1]
            with Image.open(master) as original:
                width = min(original.width - left, local[2] + 16)
                height = min(original.height - top, local[3] + 16)
            crop = f'{width}x{height}+{left}+{top}'
            data = subprocess.check_output(['jpegtran', '-copy', 'all', '-optimize', '-crop', crop, master])
        with Image.open(master) as source, Image.open(io.BytesIO(data)) as piece:
            if (source.info.get('icc_profile') != piece.info.get('icc_profile')
                    or source.crop(box).tobytes() != piece.crop(local).tobytes()):
                raise SystemExit(f'{path.name}: pixels or profile differ')
        if not args.check:
            path.write_bytes(data)
    if set(CLUES.glob('*.jpg')) != expected:
        raise SystemExit('Remove stale clue files')
    print(f'{len(expected)} pixel-identical clues, {sum(path.stat().st_size for path in expected)} bytes')


if __name__ == '__main__':
    main()

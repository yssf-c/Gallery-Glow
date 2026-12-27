#!/usr/bin/env python3
"""Find where each sampled color is strongest inside its painting.

Usage:
    python3 Tools/Atlas/places.py            # Regenerate Tools/Atlas/places.json
    python3 Tools/Atlas/places.py --check    # Verify every place against its public image

The color atlas shows a small window of real paint behind each swatch. This reads
the 320 px images already published in docs/anatomy.html, never the masters, and
stores one point per color as fractions of the image. `--check` does not compare
files: it opens each image at the stored point and confirms the color is there, so
it holds across Pillow versions. Needs Pillow, like Tools/Art/pigments.py.

Where the largest area of a color is not the part words.json names, its "near"
entry limits the search to that part of the painting.
"""
from __future__ import annotations

import base64
import io
import json
import math
import re
import sys
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / 'Tools/Art'))
from pigments import CHROMA_WEIGHT, rgb_to_oklab  # noqa: E402

PLACES = Path(__file__).with_name('places.json')
WORDS = Path(__file__).with_name('words.json')
# The same soft edge the page uses to separate one color from a painting.
INNER, OUTER = 0.055, 0.095
# Half of the window's width, in pixels of the 320 px image.
REACH = 12
# How far from a "near" hint to look, as a fraction of the image.
NEARBY = 0.06


def public_images() -> dict[str, Image.Image]:
    page = (ROOT / 'docs/anatomy.html').read_text(encoding='utf-8')
    found = re.findall(r'"imageName":"([^"]+)"[^{}]*?"image":"data:image/jpeg;base64,([^"]+)"', page)
    return {name: Image.open(io.BytesIO(base64.b64decode(data))).convert('RGB') for name, data in found}


@lru_cache(maxsize=None)
def weighted(rgb: tuple[int, int, int]) -> tuple[float, float, float]:
    lightness, a, b = rgb_to_oklab(*rgb)
    return lightness, a * CHROMA_WEIGHT, b * CHROMA_WEIGHT


def distances(image: Image.Image, color: str) -> dict[tuple[int, int, int], float]:
    target = weighted(tuple(int(color[i:i + 2], 16) for i in (1, 3, 5)))
    return {rgb: math.dist(weighted(rgb), target) for rgb in set(pixels(image))}


def pixels(image: Image.Image) -> list[tuple[int, int, int]]:
    raw = image.tobytes()
    return list(zip(raw[0::3], raw[1::3], raw[2::3]))


def strongest(image: Image.Image, color: str, near: list[float] | None) -> list[float]:
    apart = distances(image, color)
    # A few pencil lines never reach the full color in a small image. Reach as far
    # as the closest 2% of the painting so that every color has a place.
    ranked = sorted(apart[rgb] for rgb in pixels(image))
    outer = max(OUTER, ranked[len(ranked) // 50])
    inner = outer * INNER / OUTER
    mask = Image.new('L', image.size)
    mask.putdata([round(255 * min(1, max(0, (outer - apart[rgb]) / (outer - inner)))) for rgb in pixels(image)])
    mask = mask.filter(ImageFilter.BoxBlur(REACH))
    width, height = image.size
    # Stay a window's width inside the edges, where scans show frame and margin.
    left, top, right, bottom = REACH, REACH, width - REACH, height - REACH
    if near:
        left, right = max(left, round((near[0] - NEARBY) * width)), min(right, round((near[0] + NEARBY) * width))
        top, bottom = max(top, round((near[1] - NEARBY) * height)), min(bottom, round((near[1] + NEARBY) * height))
    inside = mask.crop((left, top, right, bottom))
    values = inside.tobytes()
    best = values.index(max(values))
    x, y = best % inside.width + left, best // inside.width + top
    return [round((x + 0.5) / width, 3), round((y + 0.5) / height, 3)]


def nearest_at(image: Image.Image, color: str, place: list[float]) -> float:
    """Closest color inside the window, so thin lines count as well as flat areas."""
    x, y = place[0] * image.width, place[1] * image.height
    window = image.crop((round(x - REACH), round(y - REACH), round(x + REACH), round(y + REACH)))
    return min(distances(window, color).values())


def main() -> int:
    pigments = json.loads((ROOT / 'Gallery Glow/Pigments.json').read_text(encoding='utf-8'))
    images = public_images()
    if set(images) != set(pigments):
        print('docs/anatomy.html and Pigments.json list different paintings', file=sys.stderr)
        return 1
    if '--check' in sys.argv[1:]:
        places = json.loads(PLACES.read_text(encoding='utf-8'))
        lost = [f'{name} {color}' for name, sample in pigments.items()
                for color, place in zip(sample['colors'], places.get(name, [[0.5, 0.5]] * 4))
                if name not in places or nearest_at(images[name], color, place) > OUTER]
        if lost or set(places) != set(pigments):
            print('Not at its stored place: ' + ', '.join(lost or ['different paintings'])
                  + '\nRegenerate with python3 Tools/Atlas/places.py', file=sys.stderr)
            return 1
        print(f'Verified where {sum(map(len, places.values()))} colors sit in {len(places)} public images.')
        return 0
    words = json.loads(WORDS.read_text(encoding='utf-8'))['paintings']
    places = {name: [strongest(images[name], color, words[name].get('near', {}).get(str(number)))
                     for number, color in enumerate(sample['colors'], 1)]
              for name, sample in pigments.items()}
    rows = [f'  {json.dumps(name)}: {json.dumps(value)}' for name, value in places.items()]
    PLACES.write_text('{\n' + ',\n'.join(rows) + '\n}\n', encoding='utf-8')
    print(f'Placed {sum(map(len, places.values()))} colors in {len(places)} public images.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())

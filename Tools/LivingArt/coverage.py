#!/usr/bin/env python3
"""Count source texels that need displacement and wave math. Not a GPU benchmark."""
from pathlib import Path

from PIL import Image, ImageChops

app = Path(__file__).resolve().parents[2] / 'Gallery Glow'
total = still = dry = 0
for path in sorted(app.glob('Flow*.png')):
    with Image.open(path) as image:
        sky, water, foliage = image.split()
        total += image.width * image.height
        still += ImageChops.lighter(ImageChops.lighter(sky, water), foliage).histogram()[0]
        wave = ImageChops.lighter(water, foliage) if path.stem in ('Flow8', 'Flow13') else water
        dry += wave.histogram()[0]
print(f'{total} texels, {still} still ({still/total:.2%}), {dry} without waves ({dry/total:.2%})')

#!/usr/bin/env python3
"""Generate the card and hero sizes of every painting from its master.

Usage: python3 Tools/Art/prepare.py        (needs Pillow: pip install Pillow)

A painting lives at Gallery Glow/Artworks/<Artist>_<Name>.jpg, which is its
imageName with "/" replaced by "_". This writes <Artist>_<Name>-card.jpg and
<Artist>_<Name>-hero.jpg beside it, which ImageExtensions uses so that only a 4K
full-screen view ever decodes the master.

These are plain bundle files, not asset catalog entries: the app reads their
headers, picks a size and decodes that one file directly.

To add a painting: add its master, run this, add the Painting to
PaintingData.swift, run ./generate_topshelf_images.sh on a Mac, then run
python3 Tools/Release/validate.py.
"""
from pathlib import Path

from PIL import Image

ARTWORKS = Path(__file__).resolve().parents[2] / 'Gallery Glow/Artworks'
# Minimum width, minimum height, quality. Cards cover 260 pt at 2x (rounded up to
# 64 px, as ImageRequest does). Heroes cover a 1080p screen and every framed
# painting at 4K.
SIZES = {'card': (0, 576, 86), 'hero': (1920, 1088, 88)}


def masters():
    for path in sorted(ARTWORKS.glob('*.jpg')):
        if not path.stem.endswith(('-card', '-hero')):
            yield path


def main():
    for path in masters():
        with Image.open(path) as image:
            if image.info.get('progressive'):
                raise SystemExit(f'{path.name} is progressive, which decodes about twice as slowly. '
                                 'Convert it losslessly: jpegtran -copy all -optimize in.jpg > out.jpg')
            master = image.convert('RGB')
            profile = image.info.get('icc_profile')
        for tier, (width, height, quality) in SIZES.items():
            factor = min(1, max(width / master.width, height / master.height))
            size = (max(width, round(master.width * factor)), max(height, round(master.height * factor)))
            output = path.with_name(f'{path.stem}-{tier}.jpg')
            # Baseline 4:2:0 is what the Apple TV's JPEG hardware decodes fastest.
            master.resize(size, Image.Resampling.LANCZOS).save(
                output, quality=quality, subsampling=2, optimize=True, progressive=False, icc_profile=profile)
            print(f'{output.stem}: {size[0]} x {size[1]}, {output.stat().st_size // 1024} KB')


if __name__ == '__main__':
    main()

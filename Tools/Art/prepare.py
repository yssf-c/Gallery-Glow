#!/usr/bin/env python3
"""Generate the card and hero sizes of every painting from its master.

Usage: python3 Tools/Art/prepare.py        (needs Pillow: pip install Pillow)

A painting lives at Assets.xcassets/<Artist>/<Name>.imageset. This writes
<Name>-card.imageset and <Name>-hero.imageset beside it, which ImageExtensions
uses so that only a 4K full-screen view ever decodes the master.

To add a painting: add its master imageset, run this, add the Painting to
PaintingData.swift, run ./generate_topshelf_images.sh on a Mac, then run
python3 Tools/Release/validate.py.
"""
import json
from pathlib import Path

from PIL import Image

ASSETS = Path(__file__).resolve().parents[2] / 'Gallery Glow/Assets.xcassets'
# Cards cover 260 pt at 2x (rounded up to 64 px, as ImageRequest does). Heroes
# cover a 1080p screen and every framed painting at 4K.
SIZES = {'card': (0, 576, 88), 'hero': (1920, 1088, 90)}
IMAGESET = {'images': [{'filename': None, 'idiom': 'universal', 'scale': '1x'},
                       {'idiom': 'universal', 'scale': '2x'},
                       {'idiom': 'universal', 'scale': '3x'}],
            'info': {'author': 'xcode', 'version': 1}}


def masters():
    for folder in sorted(ASSETS.glob('*/*.imageset')):
        if 'brandassets' in str(folder) or folder.stem.endswith(('-card', '-hero')):
            continue
        images = json.loads((folder / 'Contents.json').read_text())['images']
        yield folder, folder / next(i['filename'] for i in images if 'filename' in i)


def main():
    for folder, path in masters():
        with Image.open(path) as image:
            if image.info.get('progressive'):
                raise SystemExit(f'{path.name} is progressive, which decodes about twice as slowly. '
                                 'Convert it losslessly: jpegtran -copy all -optimize in.jpg > out.jpg')
            master = image.convert('RGB')
            profile = image.info.get('icc_profile')
        for tier, (width, height, quality) in SIZES.items():
            factor = min(1, max(width / master.width, height / master.height))
            size = (max(width, round(master.width * factor)), max(height, round(master.height * factor)))
            output = folder.with_name(f'{folder.stem}-{tier}.imageset')
            output.mkdir(exist_ok=True)
            name = f'{folder.stem}-{tier}.jpg'
            master.resize(size, Image.Resampling.LANCZOS).save(
                output / name, quality=quality, subsampling=0, optimize=True, icc_profile=profile)
            contents = json.loads(json.dumps(IMAGESET))
            contents['images'][0]['filename'] = name
            (output / 'Contents.json').write_text(json.dumps(contents, indent=2, separators=(',', ' : ')) + '\n')
            print(f'{output.stem}: {size[0]} x {size[1]}, {(output / name).stat().st_size // 1024} KB')


if __name__ == '__main__':
    main()

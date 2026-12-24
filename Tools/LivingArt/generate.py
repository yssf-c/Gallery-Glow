"""Rebuild mask textures and shader parameters with Python 3 and Pillow.

Coordinates use a 300 x 170 study grid over the uncropped painting. Each
pipe starts a separate contour. Erode before feathering to protect edges.
"""
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).parent
APP = HERE.parents[1] / 'Gallery Glow'
profiles = json.loads((HERE / 'profiles.json').read_text())
size = (1800, 1020)


# Landmarks that must not move (boats, figures, oars, islands, lettering).
STILL = {
    2: [(226, 30), (149, 89), (171, 103)],
    5: [(18, 109), (41, 102)],
    6: [(43, 159)],
    7: [(110, 69)],
    9: [(42, 113), (201, 157)],
    12: [(33, 46)],
    13: [(164, 145)],
    15: [(170, 85), (160, 104)],
    16: [(68, 60), (140, 127)],
    17: [(230, 126), (276, 124)],
    21: [(145, 127), (238, 138)],
}


def channel(profile, name):
    layer = Image.new('L', size)
    outline = profile.get(name)
    if not outline:
        return layer
    pen = ImageDraw.Draw(layer)
    for contour in outline.split('|'):
        points = [round(float(v) * 6) for v in contour.split()]
        assert len(points) >= 6 and len(points) % 2 == 0
        pen.polygon(points, 255)
    if name == 'water' and 'boats' in profile:
        boats = iter(profile['boats'])
        for x, y, rx, ry in zip(boats, boats, boats, boats):
            pen.ellipse(((x-rx)*6, (y-ry)*6, (x+rx)*6, (y+ry)*6), 0)
    if name == 'falls':
        return layer.filter(ImageFilter.GaussianBlur(2))
    return layer.filter(ImageFilter.MinFilter(7)).filter(ImageFilter.GaussianBlur(4))


def generate():
    recipes = {}
    for key, profile in profiles.items():
        number = profile['id']
        recipes[key] = {k: profile[k] for k in ('id', 'horizon', 'center', 'travel')}
        # RGB: sky, water, wind. The two waterfall scenes use blue for falls.
        channels = [channel(profile, k) for k in ('sky', 'water', 'falls' if 'falls' in profile else 'wind')]
        mask = Image.merge('RGB', channels)
        for x, y in STILL.get(number, []):
            assert mask.getpixel((x*6, y*6)) == (0, 0, 0), (key, x, y)
        mask.save(APP / f'Flow{number}.png', optimize=True)
    assert len(recipes) == len({p['id'] for p in recipes.values()})
    (APP / 'LivingArt.json').write_text(json.dumps(recipes, indent=2) + '\n')


if __name__ == '__main__':
    generate()

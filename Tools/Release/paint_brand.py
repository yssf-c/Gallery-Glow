#!/usr/bin/env python3
"""Paint the Five o'clock icon, the Top Shelf banners and the in-app mark.

An original composition after Monet's wheatstack series. Every stroke is a small
bristle stamp with its own colour and thickness, then the paint is lit from the
upper left. The random seed is fixed, so the same script paints the same picture.

Usage: python3 Tools/Release/paint_brand.py        (needs numpy and Pillow)
Set SCALE=1 for a fast draft and OUT=<folder> to leave the asset catalog alone.
"""
import os
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'AppIcon/FiveOClock'
SCALE = int(os.environ.get('SCALE', '2'))


def rgb(code):
    return np.array([int(code[i:i + 2], 16) for i in (1, 3, 5)], np.float32) / 255


def palette(*codes):
    return np.stack([rgb(code) for code in codes])


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a * (1 - t) + b * t


def ramp(stops, t):
    keys = [key for key, _ in stops]
    colors = np.stack([rgb(code) for _, code in stops])
    return np.array([np.interp(t, keys, colors[:, i]) for i in range(3)], np.float32)


SKY = [(0, '#5a8fd0'), (.35, '#9aa6de'), (.65, '#f2b3ac'), (1, '#ffd08c')]
GLOW = ['#fff3b8', '#ffcf7a', '#ffa37c']
ACCENT = palette('#8fc4cf', '#d3a6d8', '#ffe3a8', '#7d93d8')
HILL = palette('#5a6bb4', '#7468b4', '#4f8a9c', '#8a78bf')
STRAW = palette('#ffc65c', '#ffb074', '#f7dc82', '#ff9d72', '#e9c25a', '#f3b0a0')
FURROW = palette('#5f7fc4', '#7a74c4', '#5a9aa8', '#9684cc', '#6fae96')
SHADOW = palette('#3c4ca6', '#5444a4', '#2f63a8', '#6a4fae', '#3b7a9e')
DARK = palette('#4a3a8c', '#6b3a86', '#3e4796', '#83407c')
MID = palette('#a8414a', '#8c3a66', '#c4533e', '#9a4a5a', '#74407e')
LIT = palette('#ff9a3e', '#ff7a3c', '#ffb851', '#f2603f')
RIM = palette('#ffe08a', '#ffc25a', '#fff0b4', '#ff9a5e')
DISC = palette('#fffbe0', '#fff3b0', '#ffe88c')


@dataclass(frozen=True)
class Scene:
    width: int
    height: int
    horizon: float
    center: float       # wheatstack
    top: float
    base: float
    half: float
    sun: tuple          # x, y, radius
    reach: float        # radius of the painted glow

    # Monet's stacks have soft shoulders and a base that tucks under.
    HEIGHTS = np.array([0, .03, .08, .16, .28, .42, .55, .66, .76, .86, .94, 1])
    WIDTHS = np.array([.035, .12, .205, .33, .49, .68, .845, .955, 1, .995, .975, .94])

    def spread(self, y):
        return np.interp((y - self.top) / (self.base - self.top), self.HEIGHTS, self.WIDTHS) * self.half

    def edge(self, y, side):
        wobble = lambda v: 7 * np.sin(v / 47) + 4 * np.sin(v / 19 + 1)
        return self.center + side * self.spread(y) + (wobble(y) if side > 0 else -wobble(y + 31)) * .6

    def ridge(self, x):
        return self.horizon - 46 - 24 * np.sin(x / 210 + .6) - 12 * np.sin(x / 83)


ICON = Scene(1280, 768, 442, 590, 172, 652, 322, (935, 262, 50), 470)
# Both banner widths come from this one painting; the narrow one is its middle.
BANNER = Scene(2320, 720, 440, 1530, 168, 604, 296, (1868, 236, 50), 560)
SCENES = {'icon': ICON, 'banner': BANNER}


class Canvas:
    """Premultiplied colour, coverage and paint thickness."""

    def __init__(self, scene, rng):
        self.w, self.h = scene.width * SCALE, scene.height * SCALE
        self.rng = rng
        self.color = np.zeros((self.h, self.w, 3), np.float32)
        self.alpha = np.zeros((self.h, self.w), np.float32)
        self.paint = np.zeros((self.h, self.w), np.float32)

    def stroke(self, x, y, length, width, angle, color, bend=0):
        x, y, length, width = x * SCALE, y * SCALE, length * SCALE, width * SCALE
        c, n = np.cos(angle), np.sin(angle)
        pad = width * .55 + abs(bend) * length / 4 + 1
        mx, my = abs(c) * length * .52 + abs(n) * pad + 1, abs(n) * length * .52 + abs(c) * pad + 1
        x0, x1 = int(max(0, x - mx)), int(min(self.w, x + mx))
        y0, y1 = int(max(0, y - my)), int(min(self.h, y + my))
        if x1 - x0 < 2 or y1 - y0 < 2:
            return
        dx = np.arange(x0, x1, dtype=np.float32) - x
        dy = (np.arange(y0, y1, dtype=np.float32) - y)[:, None]
        u = dx * c + dy * n
        v = (-dx * n + dy * c) - bend * u * u / length
        across, along = v / (width / 2), u / (length / 2)
        # Uneven bristles: some carry more paint, and some lift off early.
        count = max(5, int(width / 2.4))
        load, lift = self.rng.random(count + 3), self.rng.random(count + 3)
        p = np.clip((across + 1) / 2 * count, 0, count + 1)
        i = p.astype(int)
        f = p - i
        bristle = load[i] * (1 - f) + load[i + 1] * f
        ragged = lift[i] * (1 - f) + lift[i + 1] * f
        a = (1 - smooth(.78, 1.02, np.abs(across))) * (1 - smooth(-.16, .03, np.abs(along) - 1 + .28 * ragged))
        a *= np.clip(1.25 - (1 - bristle) * (.35 + .5 * np.clip(along, 0, 1)), 0, 1)
        box = (slice(y0, y1), slice(x0, x1))
        cover = a[..., None]
        self.color[box] = self.color[box] * (1 - cover) + color * (1 + .20 * (bristle - .5))[..., None] * cover
        self.paint[box] = (self.paint[box] * (1 - a * .75)
                           + a * (.35 + .75 * bristle + .35 * smooth(.55, .85, np.abs(across))))
        self.alpha[box] = 1 - (1 - self.alpha[box]) * (1 - a)

    def lit(self, depth=.17):
        gx, gy = np.zeros_like(self.paint), np.zeros_like(self.paint)
        gx[:, 1:-1] = self.paint[:, 2:] - self.paint[:, :-2]
        gy[1:-1] = self.paint[2:] - self.paint[:-2]
        light = np.clip(gx * .6 + gy * .8, -1, 1)
        color = self.color * (1 + depth * 1.5 * light[..., None]) + .10 * np.clip(light - .25, 0, 1)[..., None]
        return np.dstack([np.clip(color, 0, 1), self.alpha])


def vary(rng, color, value=.05, hue=.045):
    return np.clip(color + rng.normal(0, value, 1) * .7 + rng.normal(0, hue, 3), 0, 1).astype(np.float32)


def pick(rng, colors):
    return colors[rng.integers(len(colors))]


def paint_back(s, rng):
    canvas = Canvas(s, rng)
    sx, sy, _ = s.sun
    more = s.width / ICON.width
    dusk = s.base - 52  # where the cast shadow starts

    def sky(n, length, width):
        for _ in range(int(n * more)):
            x = rng.uniform(-20, s.width + 20)
            y = rng.uniform(-20, s.ridge(x) + 4)
            d = np.hypot(x - sx, (y - sy) * 1.1) / s.reach
            c = ramp(SKY, np.clip(y / s.horizon + rng.normal(0, .05), 0, 1))
            glow = ramp([(0, GLOW[0]), (.38, GLOW[1]), (1, GLOW[2])], min(d, 1))
            c = mix(c, glow, float(1 - smooth(.15, 1, d + rng.normal(0, .07))) * .95)
            if rng.random() < .13:
                c = mix(c, pick(rng, ACCENT), .55)
            # Strokes circle the sun and slant away from it.
            around = np.arctan2(y - sy, x - sx) + np.pi / 2
            angle = mix(-.62, ((around + np.pi / 2) % np.pi) - np.pi / 2, float(1 - smooth(.3, 1.1, d)))
            canvas.stroke(x, y, rng.uniform(*length), rng.uniform(*width), angle + rng.normal(0, .2),
                          vary(rng, c), rng.normal(0, .25))

    def ground(n, length, width):
        for _ in range(int(n * more)):
            y = s.horizon - 6 + (s.height + 20 - s.horizon) * rng.random() ** .85
            x = rng.uniform(-20, s.width + 20)
            t = (y - s.horizon) / (s.height - s.horizon)
            furrow = np.sin(y / (13 + 16 * t) + x / 330 + 1.2 * np.sin(x / 190))
            sunlit = furrow + .55 * np.exp(-((x - sx) / 520) ** 2) + rng.normal(0, .3) > -.62
            c = pick(rng, STRAW if sunlit else FURROW)
            f = np.clip((y - dusk) / 170, 0, 1.2)
            if (y > dusk + rng.normal(0, 8)
                    and abs(x - (s.center - 60 - 330 * f)) < s.half - 47 + 50 * f + rng.normal(0, 26)):
                c = pick(rng, SHADOW)
            canvas.stroke(x, y, rng.uniform(*length) * (.6 + .7 * t), rng.uniform(*width) * (.6 + .7 * t),
                          rng.normal(-.03, .14 if length[1] > 90 else .30), vary(rng, c), rng.normal(0, .2))

    def hills(n):
        for _ in range(int(n * more)):
            x = rng.uniform(-10, s.width + 10)
            y = rng.uniform(s.ridge(x), s.horizon + 10)
            haze = float(np.exp(-((x - sx) / 230) ** 2)) * .42
            c = mix(pick(rng, HILL), rgb(GLOW[1]), haze)
            canvas.stroke(x, y, rng.uniform(24, 52), rng.uniform(9, 15), rng.normal(-.05, .3),
                          vary(rng, c), rng.normal(0, .3))

    def stubble(n):
        for _ in range(int(n * more)):
            y = s.horizon + 22 + (s.height - s.horizon - 10) * rng.random()
            x = rng.uniform(0, s.width)
            t = (y - s.horizon) / (s.height - s.horizon)
            f = np.clip((y - dusk) / 170, 0, 1.2)
            shaded = y > dusk - 4 and abs(x - (s.center - 60 - 330 * f)) < s.half - 22 + 50 * f
            c = pick(rng, SHADOW if shaded else STRAW)
            c = mix(c, pick(rng, FURROW) if shaded else rgb('#ffffff'), .28)
            canvas.stroke(x, y, rng.uniform(12, 24) * (.6 + .9 * t), rng.uniform(4, 7) * (.7 + .6 * t),
                          np.pi / 2 + rng.normal(.25, .35), vary(rng, c))

    sky(1100, (90, 150), (26, 40)); ground(700, (80, 150), (20, 32)); hills(420)
    sky(1500, (44, 90), (13, 22)); ground(1300, (40, 90), (10, 19)); hills(260)
    sky(500, (26, 50), (8, 13)); ground(700, (24, 52), (6, 11)); stubble(520)
    image = canvas.lit()
    # tvOS needs an opaque back layer, so nothing may show between strokes.
    under = np.ones_like(image[..., :3]) * rgb(SKY[2][1])
    line = int(s.horizon * SCALE)
    under[line - 44 * SCALE:line] = HILL.mean(0)
    under[line:] = STRAW.mean(0)
    image[..., :3] = np.clip(image[..., :3] + under * (1 - image[..., 3:]), 0, 1)
    image[..., 3] = 1
    return image


def paint_sun(s, rng):
    canvas = Canvas(s, rng)
    sx, sy, radius = s.sun
    for n, length, width in [(70, (34, 56), (16, 24)), (80, (22, 40), (9, 15))]:
        for _ in range(n):
            a = rng.uniform(0, 2 * np.pi)
            q = np.sqrt(rng.random()) * (radius - 8)
            canvas.stroke(sx + np.cos(a) * q, sy + np.sin(a) * q, rng.uniform(*length) * radius / 55,
                          rng.uniform(*width) * radius / 55, a + np.pi / 2 + rng.normal(0, .2),
                          vary(rng, pick(rng, DISC), .015, .012), .5)
    image = canvas.lit(.10)
    y, x = np.mgrid[0:canvas.h, 0:canvas.w].astype(np.float32) / SCALE
    d = np.hypot(x - sx, y - sy)
    halo = .62 * np.exp(-(d / (radius * 1.5)) ** 2) + .30 * np.exp(-(d / (radius * 3.6)) ** 2)
    halo *= 1 - smooth(radius * 6, radius * 8, d)
    a = image[..., 3]
    alpha = a + halo * (1 - a)
    color = (image[..., :3] + rgb(GLOW[0]) * (halo * (1 - a))[..., None]) / np.maximum(alpha, 1e-4)[..., None]
    return np.dstack([np.clip(color, 0, 1), alpha])


def paint_stack(s, rng):
    canvas = Canvas(s, rng)

    def fill(n, length, width, inset):
        for _ in range(n):
            size = rng.uniform(*length)
            y = rng.uniform(s.top + 6 + size * .3, s.base - size * .5)
            h = s.spread(y) - inset
            if h < 4 or rng.random() > s.spread(y) / s.half + .12:
                continue
            x = s.center + rng.uniform(-1, 1) * h
            u, t = (x - s.center) / max(s.spread(y), 20), (y - s.top) / (s.base - s.top)
            facing = u + rng.normal(0, .16)
            c = pick(rng, LIT if facing > .70 else MID if facing > -.12 else DARK)
            if rng.random() < .10:
                c = mix(c, pick(rng, MID if rng.random() < .6 else SHADOW), .7)
            c = c * (1 - .22 * float(smooth(.82, 1.02, t)))
            slope = (s.spread(y + 8) - s.spread(y - 8)) / 16
            canvas.stroke(x, y, min(size, 30 + s.spread(y) * 1.2), rng.uniform(*width),
                          np.pi / 2 - np.arctan(u * slope) + rng.normal(0, .17),
                          vary(rng, c, .04, .035), rng.normal(0, .2))

    def contour(side, colors, n, width, low, high, inset):
        for _ in range(n):
            y = s.top + (s.base - s.top - 22) * rng.uniform(low, high)
            slope = (s.edge(y + 8, side) - s.edge(y - 8, side)) / 16
            canvas.stroke(s.edge(y, side) - side * (inset + abs(rng.normal(0, 5))), y, rng.uniform(26, 58),
                          rng.uniform(*width), np.pi / 2 - np.arctan(slope) + rng.normal(0, .09),
                          vary(rng, pick(rng, colors), .03, .03), side * -.1)

    fill(1500, (60, 100), (20, 30), 17)
    fill(2200, (36, 72), (10, 17), 9)
    fill(1500, (20, 44), (5, 10), 5)
    contour(-1, DARK, 150, (9, 15), .01, .97, 9)
    contour(-1, SHADOW, 70, (5, 9), .05, .95, 5)
    contour(1, LIT, 150, (9, 15), .01, .97, 9)
    contour(1, RIM, 190, (5, 10), .0, .94, 4)
    for _ in range(34):  # the thatched tip
        q = rng.uniform(-1, 1)
        if q > -.1:
            c = pick(rng, RIM if rng.random() < .45 else LIT)
        else:
            c = pick(rng, MID if rng.random() < .5 else DARK)
        canvas.stroke(s.center + q * 30, s.top + 1 + 24 * q * q + rng.uniform(0, 9), rng.uniform(18, 30),
                      rng.uniform(7, 12), np.arctan(1.5 * q) + rng.normal(0, .2), vary(rng, c), .35)
    for _ in range(130):  # shade where the stack meets the field
        x = s.center + rng.uniform(-1, 1) * s.half * .92
        canvas.stroke(x, s.base + rng.uniform(-13, 3), rng.uniform(26, 60), rng.uniform(6, 11), rng.normal(0, .2),
                      vary(rng, pick(rng, SHADOW if rng.random() < .8 else DARK)))
    image = canvas.lit()
    a = image[..., 3:]
    image[..., :3] = np.where(a > .01, image[..., :3] / np.maximum(a, .01), image[..., :3])
    return np.clip(image, 0, 1)


LAYERS = {'back': (paint_back, 1890), 'middle': (paint_sun, 1897), 'front': (paint_stack, 1904)}


def paint(job):
    scene, layer = job
    painter, seed = LAYERS[layer]
    pixels = painter(SCENES[scene], np.random.default_rng(seed))
    return job, Image.fromarray((pixels * 255 + .5).astype(np.uint8), 'RGBA')


def flatten(layers):
    image = layers['back'].copy()
    image.alpha_composite(layers['middle'])
    image.alpha_composite(layers['front'])
    return image.convert('RGB')


def lettered(banner):
    """Set the existing lettering in the sky, over slightly quieter brushwork."""
    size = lambda *v: tuple(round(n * SCALE) for n in v)
    letters = Image.open(SOURCE / 'lettering.png').convert('L')
    letters = letters.resize(size(letters.width / 2, letters.height / 2), Image.LANCZOS)
    calm = Image.new('L', banner.size)
    calm.paste(150, (*size(290, 70), *size(960, 370)))
    calm = calm.filter(ImageFilter.GaussianBlur(70 * SCALE))
    banner = Image.composite(banner.filter(ImageFilter.GaussianBlur(9 * SCALE)), banner, calm)
    banner.paste(Image.new('RGB', letters.size, '#1d174a'), size(320, 92), letters)
    return banner


def main():
    out = Path(os.environ['OUT']) if 'OUT' in os.environ else ROOT / 'Gallery Glow/Assets.xcassets'
    brand = out / 'App Icon & Top Shelf Image.brandassets'

    writer = ThreadPoolExecutor(4)
    writes = []

    def save(image, size, path):
        path.parent.mkdir(parents=True, exist_ok=True)
        image = image if image.size == size else image.resize(size, Image.LANCZOS)
        # Opaque banners have fine colored lettering. Keep full chroma resolution.
        options = dict(quality=96 if path.stem.endswith('@1x') else 95, subsampling=0) if path.suffix == '.jpg' else {}
        writes.append(writer.submit(image.save, path, optimize=True, **options))

    with ProcessPoolExecutor(min(6, os.cpu_count() or 1)) as pool:
        painted = dict(pool.map(paint, [(scene, layer) for scene in SCENES for layer in LAYERS]))
    icon = {layer: painted['icon', layer].resize((1280, 768), Image.LANCZOS) for layer in LAYERS}
    for layer, image in icon.items():
        image = image.convert('RGB') if layer == 'back' else image
        folder = f'{layer.capitalize()}.imagestacklayer/Content.imageset'
        save(image, (400, 240), brand / 'App Icon.imagestack' / folder / f'{layer}-400x240@1x.png')
        save(image, (800, 480), brand / 'App Icon.imagestack' / folder / f'{layer}-400x240@2x.png')
        save(image, (1280, 768), brand / 'App Icon - App Store.imagestack' / folder / f'{layer}-1280x768.png')
    flat = flatten(icon)
    square = flat.crop((244, 0, 1012, 768))
    save(square, (144, 144), out / 'GalleryBrandIcon.imageset/gallery-brand-icon.png')

    banner = lettered(flatten({layer: painted['banner', layer] for layer in LAYERS}))
    # Brushwork hides this rounding, and it halves the size of the 4K files.
    banner = banner.point([min(255, round(v / 8) * 8) for v in range(256)] * 3)
    middle = banner.crop((200 * SCALE, 0, 2120 * SCALE, 720 * SCALE))
    for scale in (1, 2):
        save(banner, (2320 * scale, 720 * scale),
             brand / 'Top Shelf Image Wide.imageset' / f'top-shelf-wide-2320x720@{scale}x.jpg')
        save(middle, (1920 * scale, 720 * scale),
             brand / 'Top Shelf Image.imageset' / f'top-shelf-1920x720@{scale}x.jpg')
    if 'OUT' not in os.environ:
        save(flat, (1280, 768), SOURCE / 'icon-tvos.png')
        save(square, (1024, 1024), SOURCE / 'icon-square.png')
    for write in writes:
        write.result()
    print('Painted the layered icon, both Top Shelf banners and the in-app mark.')


if __name__ == '__main__':
    main()

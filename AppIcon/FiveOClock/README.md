# Five o'clock

The Gallery Glow icon since 1.1: a wheatstack late in the day, after Monet's series.
It is an original composition painted by a script, not a crop of a museum image.

The field and sky, the sun, and the stack are separate layers, so they move apart
when Apple TV tilts the icon.

```sh
python3 Tools/Release/paint_brand.py    # needs numpy and Pillow
```

This paints the icon layers, both Top Shelf banners, the mark on the purchase
screen, and the two previews here. The seed is fixed, so it repeats exactly.

- `lettering.png`: the banner text as an alpha mask, set in Avenir Next and Baskerville
- `favicon.svg`: simplified website icon. `docs/favicon.svg` is a copy, and the PNG and
  ICO files in `docs/` are rendered from it. `docs/apple-touch-icon.png` is
  `icon-square.png` at 180 pixels

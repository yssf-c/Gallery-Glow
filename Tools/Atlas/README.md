# Color atlas

Builds `docs/atlas.html`, the "Follow a color" page, and the ribbon that links to
it from the home page.

```sh
node Tools/Atlas/build.mjs            # write the page, its images and the ribbon
node Tools/Atlas/build.mjs --check    # fail if any of them is out of date
node --test Tools/Atlas/atlas.test.mjs
python3 Tools/Atlas/places.py --check # confirm every color is where the page says (Pillow)
```

`Tools/Release/validate.py` runs the `--check` too, so CI catches a stale page.

## Where everything comes from

| On the page | Source |
| --- | --- |
| Titles, artists, years | `Gallery Glow/PaintingData.swift` |
| Four colors per painting | `Gallery Glow/Pigments.json` |
| Things to look for, and where | `Gallery Glow/Details.json` |
| Museum records | `Tools/Art/SOURCES.md` |
| 320 px paintings | The JPEGs already embedded in `docs/anatomy.html`, byte for byte |
| Four larger paintings | The images already on the home page |
| Color names, alt text, opening pair, neighbors | `words.json`, written by hand |
| Where each color sits | `places.json`, written by `places.py` |

The 4K artwork is never opened or copied. A test fails if the page refers to an
image that was not already public.

## The rules

- Colors are compared in OKLab. Under 0.03 apart, the page picks the painting
  furthest away in time. If nothing is that close, it picks the nearest color.
- A route never visits a painting twice, so every color leads through all of them.
- The headline follows the measurement: up to 0.015 is "Almost the same color",
  up to 0.035 "A close match", and otherwise "The nearest match".
- A color name says what is painted there, never which paint was used. To check a
  name, open the page and choose "Show only this color".

These live in `docs/atlas-model.js`, which the build and the browser share.

## After changing the collection

1. Regenerate `Pigments.json` and `docs/anatomy.html`.
2. Add the painting's color names and alt text to `words.json`.
3. Run `places.py`. If a color landed away from the part you named, add a `near`
   point for it and run it again.
4. Run `build.mjs`. It stops if anything is missing, or if one of the neighbors no
   longer leads where `words.json` says.

## In a browser

`smoke.mjs` drives the page with a Playwright and Chromium you already have. It
covers the keyboard, touch, reduced motion, no scripts, shared links, the back
button, quick repeated choices and widths from 320 to 2200 px.

```sh
PLAYWRIGHT=/path/to/playwright/index.mjs CHROME=/path/to/chrome \
  node Tools/Atlas/smoke.mjs [folder for screenshots]
```

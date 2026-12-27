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

## Wallpaper maker

Choose **Make a wallpaper** below a pair of paintings. Either painting contributes
four measured colors. Pick Woodblock, Light Veil or Marbled, then use the arrows
to explore 99 compositions. Each variation has the same seed on the phone,
desktop and square formats. The screen changes the framing. Exports are
1440 × 3120, 3840 × 2160 or 2160 × 2160 pixel PNGs made locally.

The small preview renders on the page. A worker produces the full-size PNG.
Changing an option or closing the dialog cancels that job. Browsers without
worker rendering use an ordinary canvas and may pause briefly on save.

## Your exhibition

**Hang an exhibition**, beside the wallpaper maker, hangs every painting met on the
current route, each on the color that led to it. Nobody has to collect anything:
the route is the collection. Once a visitor names, moves, recolors or takes down a
painting the exhibition is theirs, and paintings found later wait under "Also found
on the way" until they are hung.

- `docs/atlas-room.js` holds the room. Its markup and CSS are the same on the page
  and in the saved file, and it runs without scripts. Walls turn with
  a CSS view timeline. In a browser without one, or when less motion is asked for,
  they slide past in a straight line.
- `docs/atlas-exhibition.js` opens the room, moves through it and arranges it.
- `docs/atlas-poster.js` lays out and draws the poster.

Two things can be taken home, both made on the device. The poster is a 2480 × 3508
PNG (A4 at 300 dpi). The room is one HTML file with its pictures inside, a policy
that blocks every request, and no script. It keeps the alt text, works from the
keyboard and prints one wall to a page.

The exhibition lives in the tab's memory. Nothing is written to storage, so a
reload empties it and the page says to save the room. Seventeen of the pictures
are only 320 px wide, which is why they hang small on large walls.

To carry the atlas on a laptop without a connection, run the following from
the repository root. Open the resulting HTML file in a modern browser. Only
the links to other pages, museums and the App Store require a connection.

```sh
node Tools/Atlas/portable.mjs
node --test Tools/Atlas/atlas.test.mjs Tools/Atlas/print.test.mjs
```

With the same Playwright and Chrome environment variables as the smoke test,
the following commands exercise real downloads and compare the exported PNGs
with their previews. The last command checks one variation of every painting,
size and style. Increase the final argument to 99 for the full collection.
That can take several hours on a single core. Pass an additional starting
variation to resume from that number.

```sh
node Tools/Atlas/wallpaper-smoke.mjs output/Follow-a-color.html
node Tools/Atlas/proof.mjs output/Follow-a-color.html 1
```

`exhibition-smoke.mjs` visits the room on the served page and in the single file.
It saves both keepsakes with the connection off, then opens the saved room with
scripts off. `ONLY="part of a name"` runs some of its scenarios.

```sh
node Tools/Atlas/exhibition-smoke.mjs output/Follow-a-color.html [folder for proofs]
```

## A larger edition for your own screen

The usual portable edition keeps the same images as the public site. For a
projector or a large display, build a local copy with the app's existing
`-hero.jpg` pictures. This includes a larger JPEG for every painting and also
uses those files when saving a room or a poster. The gallery works offline.
Keep this edition and its exports outside the public website.

```sh
node Tools/Atlas/portable.mjs --large
```

Open `artifacts/Follow-a-color-large.html`. The larger edition takes about
17 MB and uses more memory when all 21 works are on the walls.

To check printing with Chromium and Poppler, use the Playwright and Chrome
paths above. This exercises one complete route. Append 84 to test every
starting color, each with a fresh room, A4 and US Letter, and no network or
scripts in the saved room. It checks the decoded picture dimensions and
every printed title, artist, color and viewing note.

```sh
node Tools/Atlas/room-proof.mjs artifacts/Follow-a-color-large.html
```

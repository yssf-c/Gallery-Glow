# Where is this?

A close-looking game. You get one small piece of a painting in a loupe, and a
clue. Find the painting it came from, then find the place. The answer is a short
observation, something else to look for, and a way of looking that works on any
painting.

There are three editions of the same casebook:

| Edition | Details | Pictures |
| --- | --- | --- |
| Apple TV, `MysteryView.swift` | One a day free, all 32 with Lifetime | The 4K masters |
| The website, `docs/where.html` | 8 | Only images the site already published |
| One take-home file, `portable.mjs` | 32 | The app's own images. Not for publishing |

## The cases

`Gallery Glow/Cases.json` is written by hand. Every place was chosen by looking at
the full-size painting. For each case:

- `x` and `y` are the center in the original image, from 0 to 1. `r` is the radius
  as a share of the **width**, so a circle stays a circle.
- `looks` describes the piece for someone who cannot see it. It must not give the
  painting away, and neither may `clue` or `nudge`.
- `nudge` is the hint in front of the six paintings, and `where` the hint in front
  of the right one.
- `found` is what a curator would say, and `then` is what to try next.
- `suspects` are five other paintings. The first two stay up after the second hint.
- `lamp` brightens a detail that is lost in the dark.

Check facts against the museum's own page before publishing a new case. Add the reference to the [curator’s notebook](NOTES.md).

## The rules

`Mystery.swift` and `docs/where-model.js` hold the same rules. Their tests compare
both with the same values, so change them together.

- A guess counts within 6% of the width, or anywhere inside the piece if it is
  larger. The remote moves in twelve steps, which reaches every part.
- A near miss says which way to go. Nothing counts down and no points are lost.
- Three hints lead to the painting and three more to the place.
- "Today's detail" is always in the free Painting of the Day. That painting hangs
  at the top of the gallery, so this round starts in front of it.
- The app remembers which details were found, on the device only. The web editions
  save nothing.

## Build and check

```sh
node Tools/Where/build.mjs            # docs/where.html and the home page pieces
node Tools/Where/build.mjs --check
node --test Tools/Where/where.test.mjs
bash Tools/test-core.sh               # the same rules in Swift
node Tools/Where/portable.mjs         # artifacts/Where-is-this.html, needs Pillow
```

`PUBLIC` in `build.mjs` lists the details on the website. Add one only if a
published image is sharp enough to show it.

To play every edition in a real browser, with any Playwright on the machine:

```sh
PLAYWRIGHT=/path/to/playwright/index.mjs CHROME=/path/to/chrome \
  node Tools/Where/smoke.mjs [take-home.html] [folder for screenshots]
```

It uses a mouse, a keyboard and a finger, plays all the pieces, and checks hints,
reduced motion, dark mode, narrow screens, printing and the page without scripts.

The private file also includes [postcards](POSTCARDS.md). Both activities use the same set of WebP images, up to 2880 pixels wide. A card keeps its own six paintings and opens independently. Keep these files private.

The browser checks run at most four workers on the website and two on the large take-home file. Set `WHERE_WORKERS=1` on a busy machine to play one case at a time.

# Wish you were here.

The part of the take-home edition where you hide and a friend looks. Stand anywhere
in one of the 21 paintings, write a postcard from there, and let someone find you.
It is never on the website or in the app.

1. **Stand.** Pick a painting and drag the ring. The front of the card shows the piece
   and takes its color from the paint under it.
2. **Write.** A name, a clue and a few words for when you are found. All of it can stay
   empty. Six lines to borrow follow the six ways to look.
3. **Send.** Pass the screen over, save the card as a file, or print it.

The friend opens an envelope, picks one of six stamps, and finds the place with the
same loupe and the same rules as every other piece. Then it is their turn to hide.

## What a saved postcard is

One HTML file of about 5 MB, `Gallery-Glow-postcard.html`. It opens in a web browser
without a connection. Inside are the words, the piece, six paintings and this same
page, so the friend can write back from those six and save a new file. A reply does
not carry the first card along.

- The name of the file, its title and its address never say who it is for.
- There is no date and nothing about the device. Nothing is stored in the browser.
- Its policy allows one script by its hash and no requests. Words are only ever text.
- The place, the painting and the last words are **put away, not locked**. They do not
  show in the page or its source, but someone determined can undo it. Do not put a
  real secret on a postcard.
- The file carries six of the app's pictures. Give it to a friend, do not publish it.
- Some apps preview a file without running it. Then it shows the piece, the clue and
  the six stamps, and asks to be opened in a browser.

When the screen is passed over, the draft is deleted first. Going back, reloading or
looking through the page does not bring the answer up.

## On paper

One page, A4 or Letter: a six by four inch card to cut out and fold back along the
middle, and a slip with the answer to keep. Switch on background graphics if the
front comes out white.

## The files

| File | What it does |
| --- | --- |
| `postcard-model.js` | The rules: words, sizes, color, the six stamps, packing, the saved page |
| `postcard.js`, `postcard.css` | The screens |
| `postcard.mjs` | Joins the script, and adds everything to the page in `portable.mjs` |
| `postcard-pictures.py` | WebP pictures 2880 pixels wide, for a close look anywhere |

`where-model.js` still decides what counts as found. The pictures add about 11 MB to
the take-home file.

## Build and check

```sh
node Tools/Where/portable.mjs                 # the take-home edition, postcards included
node Tools/Where/postcard.mjs                 # only the postcards, to work on them
node --test Tools/Where/postcard.test.mjs
PLAYWRIGHT=/path/to/playwright/index.mjs CHROME=/path/to/chrome \
  node Tools/Where/postcard-smoke.mjs take-home.html [--only=words] [folder for screenshots]
```

The browser checks use one window at a time. `--only` runs the ones whose names
contain those words, such as `--only=mouse` or `--only=hostile`.

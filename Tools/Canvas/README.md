# Blank Canvas

Turns a painting from the app into an ordered list of brush strokes, so it can be
painted again over an evening. The app plays the list on Apple TV and the player
here plays the same file in a browser. The order is imagined. It is not a record of
how the artist worked, and the app says so on screen.

## Paint

```sh
bash Tools/Canvas/paint.sh               # every plan
bash Tools/Canvas/paint.sh monet-cliffs  # one
```

Needs Rust and nothing else. One painting takes about a minute on a desktop. The same
plan always gives the same file. Results go into `Gallery Glow/Canvases`: the strokes
([FORMAT.md](FORMAT.md)), a small preview for the menus, and the brush texture that
all paintings share.

## Look

```sh
node Tools/Canvas/serve.mjs              # then open the address it prints
```

Drag the bar to any moment, choose how long the painting takes, and compare with the
artwork. `?at=0.5` opens at a moment. It needs WebGL 2 and sends nothing anywhere.
`painter render` makes still frames without a browser or a GPU.

## Check

```sh
node --test Tools/Canvas/canvas.test.mjs
bash Tools/test-core.sh
```

## Add a painting

Copy a file in `plans/`. Coordinates are pixels in a view of the whole artwork that is
1920 wide. `painter areas` draws the outlines over the picture.

- `passages` are what gets painted, in order: background first, figures last. `order`
  changes the order of finishing.
- `object` marks something painted over a finished background. The outline can be loose.
  `apart` says how different its pixels are from the background; 0 trusts the outline.
- `angle` is the way the hand moves there, `follow` how far the forms overrule it.
- `sketch` lines belong to the underdrawing. Draw the figures the way you would.
- `size`, `long`, `detail` and `time` adjust the brush and the share of the evening.

`recipes.json` holds the brushes for each stage. Then add the painting to
`StrokeFilm.paintings` in the app. Choose oil paintings with visible brushwork:
prints and drawings look wrong, and the picture must be free of rights.

## How it works

`paint.rs` compares the canvas with the artwork again and again and puts the next
strokes where the difference is largest. It works one passage at a time, sorts nearby
strokes into a few loaded colors, darks first, and moves on to the next spot. Things
that are not painted yet are first taken out of the picture, so the sea is finished
behind a boat before the boat arrives. The lightest lights and darkest darks wait for
the end.

Early strokes have one color. Later ones take more and more of their color from the
artwork itself (`truth` in the format), and after the last stroke the rest fades in.
That is why the finished picture is the artwork, not a copy.

The brush exists three times and must stay the same: `painter/src/brush.rs`,
`player/shaders.mjs` and `Gallery Glow/BlankCanvas.metal`.

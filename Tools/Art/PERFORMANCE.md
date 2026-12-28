# Artwork performance

Compared with Git revision `1ed7fb3` on a Ryzen 5 5500, Linux, Pillow 12.1.1 and headless Chromium 158.0.8127.18. Timings below are median / nearest-rank p95 in milliseconds on an otherwise quiet machine. Apple TV timings and App Store size still need the Mac checks below.

## Mystery and gallery

The home page shows up to two mystery circles. Each used to decode a master even before opening the game. The game also uses these circles in the clue panel. The new files contain whole JPEG blocks with padding for chroma interpolation. Both paths read the master header. Only a missing or unusable tile needs the old full decode. The canvas and its magnifying glass still share the master.

| Pillow operation | Samples | Before | After |
| --- | ---: | ---: | ---: |
| Open, decode, crop all 32 clues in sequence, time per clue | 32 | 42.687 / 56.092 | 0.763 / 1.560 |
| Same, three subsequent passes, range of medians | 3 × 32 | 45.715–46.725 | 0.619–0.678 |
| Highest process RSS, separate processes, KiB | 1 each | 80,108 | 26,708 |
| Largest source plus copied piece, 4 bytes/pixel | 32 | 44,751,632 B | 1,738,336 B |

The first row used fresh processes and warm files. The decoder test excludes UIKit color conversion, GPU memory and the eight-entry, 6 MiB piece cache. The 32 decoded crops matched every RGB byte and ICC profile. At native resolution the dark cash register and the small figures around the bird pots also matched by eye.

| Unchanged source tier | File bytes | Decode ms, 21 works | Largest single bitmap at 4 B/px |
| --- | ---: | ---: | ---: |
| Cards for grid, exhibition covers and suspects | 2,525,991 | 2.108 / 3.494 | 2,923,776 B |
| Hero for HD, focus prefetch and 4K stand-in | 10,637,454 | 7.955 / 12.788 | 10,436,096 B |
| Full painting, live art, exhibition and loupe | 52,695,406 | 43.834 / 57.579 | 44,253,184 B |

These are full file decodes. ImageIO can downsample further. All cards together would use 48,803,328 B. A transitioning viewer may retain several sizes or paintings at once. These counts exclude row padding and caches. A flat 3840 × 2160 surface is 33,177,600 B, but aspect fill, detail views, the loupe and the canvas can need pixels beyond those bounds. All original paintings and derivatives remain untouched. The only exact duplicate image inputs were three small black motion masks. Keeping their names preserves the existing recipe and validation rules.

## Packaging

The four opaque Top Shelf banners now use baseline 4:4:4 JPEG, quality 96 at 1x and 95 at 2x. They fell from 14,414,763 to 9,750,033 bytes. Luma SSIM was 0.9933–0.9934 at 1x and 0.9901–0.9903 at 2x. I saw no change in lettering or brushwork in side-by-side 1:1 crops. The layered icons retain PNG alpha. The new clue tiles cost 1,507,876 bytes.

All tracked app and extension image inputs fell from 88,301,776 to 85,144,922 bytes, or 87,808,519 to 84,629,757 bytes in a deflated ZIP. This excludes other resources, binaries, catalog compilation and thinning. The plain-file portion grows by the clue bytes. The compiled download could grow if actool re-encodes the banners.

## Web

The atlas now finds the exact second percentile of nonnegative Float32 distances by selecting successive groups of bits. Scratch for the bins is 8 KiB. Previously it sorted a full second map. Transparent pixels stay out of the ranking.

| Venus mask, 31 samples after two warmups | Before | After |
| --- | ---: | ---: |
| 400 px, 100,400 pixels | 12.5 / 13.1 | 1.7 / 2.7 |
| 640 px, 257,280 pixels | 31.8 / 37.9 | 4.7 / 5.3 |
| 1600 px stress case, 1,606,400 pixels | 193.1 / 195.4 | 27.3 / 29.8 |
| 640 px cutoff alone | 21.4 / 21.9 | 2.3 / 2.5 |

This times mask preparation, excluding drawing and animation. Cutoffs, rendered pixel checksums at 83% progress and palettes agreed. The public Where tray already draws just eight pieces on demand. The worker already renders off the main thread in strips. Five warm 4K PNG exports per style took 682 / 704 ms for Woodblock, 796 / 822 for Veil and 518 / 585 for Marbled at baseline. Their PNG hashes still match. No speedup claimed for either path.

## Reproduce

From the repository root, use Pillow for the decoder checks, numpy and scikit-image for the payload audit and Playwright with Chromium for the browser. After editing Cases.json or a master, regenerate with `python3 Tools/Art/clues.py` and libjpeg-turbo's jpegtran. The check alone needs no jpegtran.

```sh
python3 Tools/Art/clues.py --check
python3 Tools/Art/bench.py
python3 Tools/Art/payload.py 1ed7fb3
python3 Tools/LivingArt/coverage.py
PLAYWRIGHT=/path/to/playwright/index.mjs CHROME=/path/to/chrome node Tools/Atlas/bench.mjs 1ed7fb3
bash Tools/test-core.sh
node --test Tools/Anatomy/model.test.mjs Tools/Atlas/*.test.mjs Tools/Where/*.test.mjs
python3 Tools/Release/validate.py
```

## Mac checks

1. Run the simulator tests below with a booted tvOS simulator. Check the banners in the compiled catalog and on the Home Screen. Archive the baseline and candidate in Release, export both with the same thinning options, and compare the same device in App Thinning Size Report.txt plus Assets.car and the Clues files. Check whether the catalog actually retained the savings.
2. Profile a cold launch on the same 4K Apple TV with Points of Interest, Allocations and Time Profiler. Scroll to the casebook, open six clues and enter the loupe. Compare Mystery crop and Artwork decode intervals and dirty memory. Any Missing clue tile event means the fallback ran. Verify the clue matches the magnified area, including the brightened dark clues.
3. Capture Metal System Trace and GPU counters in Live at identical weather and time. Compare still interiors, water, the two waterfalls and the edges of moving paint. Of 38,556,000 source texels, 66.41% have zero displacement and 92.78% need no wave field. The shader skips those calculations for exact zeros only. Linear filtering, SIMD divergence and compiler decisions affect actual savings. Compare frames and GPU duration before claiming a win. Check that pausing the gradient and backgrounding both viewers stop continuous submissions. The existing 640 × 360 gradient mesh, 30 Hz Live clock, exhibition sleeps, purchase handling and daily timer were left intact.

```sh
xcodebuild test -project 'Gallery Glow.xcodeproj' -scheme 'Gallery Glow' \
  -destination "platform=tvOS Simulator,id=$TVOS_SIMULATOR_ID" \
  -parallel-testing-enabled NO -only-testing:'Gallery GlowTests' \
  -only-testing:'Gallery GlowUITests/WhereIsThisUITests' \
  -only-testing:'Gallery GlowUITests/LivingArtUITests'
```

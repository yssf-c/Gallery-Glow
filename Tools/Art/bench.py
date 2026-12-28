#!/usr/bin/env python3
"""Warm file cache, cold bitmap decode. Run from the repository with Pillow."""
import math
import statistics
import subprocess
import sys
import time

from PIL import Image, __version__
from clues import APP, pieces


def report(label, jobs):
    times, sizes = [], []
    for path, box in jobs:
        start = time.perf_counter_ns()
        if label == "tile crop":
            with Image.open(masters[path]) as header:
                _ = header.size
        with Image.open(path) as image:
            image.load()
            if box:
                crop = image.crop(box)
                crop.close()
        times.append((time.perf_counter_ns() - start) / 1e6)
        sizes.append(4 * (image.width * image.height + ((box[2]-box[0]) * (box[3]-box[1]) if box else 0)))
    print(label, len(times), round(statistics.median(times), 3),
          round(sorted(times)[math.ceil(.95 * len(times)) - 1], 3), max(sizes), sum(sizes))


if __name__ == '__main__':
    if len(sys.argv) == 1:
        # Children inherit the parent's RSS high-water mark at fork, so launch
        # before decoding anything in this process.
        for mode in ('master', 'tile'):
            subprocess.run([sys.executable, __file__, mode], check=True)
    print('Pillow', __version__, 'n, median/p95 ms, peak/sum bitmap bytes at 4 B/px')
    files = sorted((APP / 'Artworks').glob('*.jpg'))
    for tier in (['card', 'hero', 'master'] if len(sys.argv) == 1 else []):
        paths = [p for p in files if next((s for s in ('card', 'hero') if p.stem.endswith('-' + s)), 'master') == tier]
        print(tier, sum(p.stat().st_size for p in paths), 'file bytes')
        report(tier, [(p, None) for p in paths])
    jobs = list(pieces())
    masters = {tile: master for master, tile, _, _ in jobs}
    if len(sys.argv) == 2:
        # Peak process RSS includes Pillow, the interpreter and JPEG scratch.
        # Run each workload in a fresh process to isolate the high-water marks.
        import resource
        if sys.argv[1] == 'master':
            report('master crop', [(p, box) for p, _, box, _ in jobs])
        else:
            report('tile crop', [(p, box) for _, p, _, box in jobs])
        print(sys.argv[1], 'peak RSS (KiB on Linux)', resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
        sys.exit()
    for _ in range(3):
        report('master crop', [(p, box) for p, _, box, _ in jobs])
        report('tile crop', [(p, box) for _, p, _, box in jobs])

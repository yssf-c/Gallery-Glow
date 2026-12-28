#!/usr/bin/env python3
"""Compare tracked image inputs with a Git revision. Needs Pillow, numpy and scikit-image."""
import hashlib
import io
from pathlib import Path
import subprocess
import sys
import zipfile

import numpy as np
from PIL import Image
from skimage.metrics import structural_similarity

ROOT = Path(__file__).resolve().parents[2]
BASE = sys.argv[1] if len(sys.argv) > 1 else '1ed7fb3'


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def profile(before):
    paths = git('ls-tree', '-r', '--name-only', BASE) if before else git('ls-files')
    seen = {}
    size = 0
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as out:
        for name in paths.decode().splitlines():
            if not name.startswith(('Gallery Glow/', 'Gallery Shelf/')) or not name.endswith(('.png', '.jpg', '.heic')):
                continue
            data = git('show', BASE + ':' + name) if before else (ROOT / name).read_bytes()
            size += len(data)
            out.writestr(name, data)
            digest = hashlib.sha256(data).digest()
            if digest in seen:
                print('duplicate', name, seen[digest])
            seen[digest] = name
            if before and '/top-shelf-' in name:
                original = Image.open(io.BytesIO(data))
                current = Image.open((ROOT / name).with_suffix('.jpg'))
                print(Path(name).name, 'luma SSIM', structural_similarity(
                    np.asarray(original.convert('L')), np.asarray(current.convert('L'))))
    print(BASE if before else 'tracked', len(seen), 'unique images, bytes raw/ZIP', size, archive.tell())


profile(True)
profile(False)

#!/usr/bin/env python3
"""Offline, deterministic paint palette generator for Gallery Glow.

Usage:
    python3 Tools/Art/pigments.py            # Regenerate Gallery Glow/Pigments.json
    python3 Tools/Art/pigments.py --check    # Verify Gallery Glow/Pigments.json is up to date

Reads each catalog painting's shipped card artwork (`Gallery Glow/Artworks/<name>-card.jpg`),
downsamples deterministically, clusters pixels in chroma-weighted OKLab perceptual space,
and selects four representative, distinctive, lightness-ordered colors (ground, light,
chromatic pop, and counterpoint) plus mean Rec. 709 relative luminance.

No runtime image decoding is required by the tvOS app; it reads `Pigments.json` directly.
"""
from __future__ import annotations

import argparse
import json
import math
import re
import sys
from pathlib import Path
from typing import Any

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CATALOG = ROOT / 'Gallery Glow/PaintingData.swift'
DEFAULT_ARTWORKS = ROOT / 'Gallery Glow/Artworks'
DEFAULT_OUTPUT = ROOT / 'Gallery Glow/Pigments.json'

# Inset margin trimmed from full-size card artwork to exclude scanner/frame edges.
INSET_RATIO = 0.015
MIN_INSET_DIMENSION = 64
# Longest edge of the deterministic BOX-downsampled analysis grid.
MAX_SAMPLE_EDGE = 256
# Number of OKLab micro-clusters before curatorial 4-color selection.
MICRO_CLUSTERS = 20
KMEANS_MAX_ITERATIONS = 25
# Chroma weight in perceptual distance so fine-art hues are not drowned out by lightness.
CHROMA_WEIGHT = 2.0
HEX_COLOR_RE = re.compile(r'^#[0-9a-f]{6}$')


def srgb_to_linear(channel_255: float) -> float:
    """Convert an sRGB channel in [0, 255] to linear light in [0, 1]."""
    v = max(0.0, min(1.0, channel_255 / 255.0))
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def linear_to_srgb_byte(linear: float) -> int:
    """Convert a linear light value in [0, 1] to an 8-bit sRGB integer."""
    v = max(0.0, min(1.0, linear))
    s = 12.92 * v if v <= 0.0031308 else 1.055 * (v ** (1.0 / 2.4)) - 0.055
    return max(0, min(255, round(s * 255.0)))


_LINEAR_LUT: tuple[float, ...] = tuple(srgb_to_linear(i) for i in range(256))


def rgb_to_oklab(r: float, g: float, b: float) -> tuple[float, float, float]:
    """Convert sRGB channels in [0, 255] to OKLab (L, a, b)."""
    rl = srgb_to_linear(r)
    gl = srgb_to_linear(g)
    bl = srgb_to_linear(b)

    l = 0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl
    m = 0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl
    s = 0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl

    l_ = math.cbrt(max(0.0, l))
    m_ = math.cbrt(max(0.0, m))
    s_ = math.cbrt(max(0.0, s))

    return (
        0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
        1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
        0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
    )


def _oklab_to_linear_rgb(L: float, a: float, b: float) -> tuple[float, float, float]:
    l_ = L + 0.3963377774 * a + 0.2158037573 * b
    m_ = L - 0.1055613458 * a - 0.0638541728 * b
    s_ = L - 0.0894841775 * a - 1.2914855480 * b

    l = l_ * l_ * l_
    m = m_ * m_ * m_
    s = s_ * s_ * s_

    return (
        +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    )


def oklab_to_rgb(L: float, a: float, b: float) -> tuple[int, int, int]:
    """Convert OKLab (L, a, b) to clamped 8-bit sRGB with chroma-preserving gamut projection."""
    L = max(0.0, min(1.0, L))
    rl, gl, bl = _oklab_to_linear_rgb(L, a, b)
    if min(rl, gl, bl) < 0.0 or max(rl, gl, bl) > 1.0:
        lo, hi = 0.0, 1.0
        for _ in range(16):
            mid = 0.5 * (lo + hi)
            cand = _oklab_to_linear_rgb(L, a * mid, b * mid)
            if min(cand) >= 0.0 and max(cand) <= 1.0:
                lo = mid
            else:
                hi = mid
        rl, gl, bl = _oklab_to_linear_rgb(L, a * lo, b * lo)
    return linear_to_srgb_byte(rl), linear_to_srgb_byte(gl), linear_to_srgb_byte(bl)


def oklab_to_hex(L: float, a: float, b: float) -> str:
    """Convert OKLab (L, a, b) to a lowercase `#rrggbb` hex string."""
    r, g, b_byte = oklab_to_rgb(L, a, b)
    return f'#{r:02x}{g:02x}{b_byte:02x}'


def oklab_distance(c1: tuple[float, float, float], c2: tuple[float, float, float]) -> float:
    """Standard Euclidean distance in OKLab perceptual space."""
    return math.sqrt((c1[0] - c2[0]) ** 2 + (c1[1] - c2[1]) ** 2 + (c1[2] - c2[2]) ** 2)


def _weighted_distance_sq(c1: tuple[float, float, float], c2: tuple[float, float, float]) -> float:
    dL = c1[0] - c2[0]
    da = (c1[1] - c2[1]) * CHROMA_WEIGHT
    db = (c1[2] - c2[2]) * CHROMA_WEIGHT
    return dL * dL + da * da + db * db


def _weighted_distance(c1: tuple[float, float, float], c2: tuple[float, float, float]) -> float:
    return math.sqrt(_weighted_distance_sq(c1, c2))


def _downsample_image(image: Image.Image) -> Image.Image:
    """Convert to RGB, trim scanner/frame margin when large enough, and BOX-downsample."""
    rgb = image.convert('RGB')
    width, height = rgb.size
    if width >= MIN_INSET_DIMENSION and height >= MIN_INSET_DIMENSION:
        mx = max(1, round(width * INSET_RATIO))
        my = max(1, round(height * INSET_RATIO))
        if width - 2 * mx >= 1 and height - 2 * my >= 1:
            rgb = rgb.crop((mx, my, width - mx, height - my))
            width, height = rgb.size
    longest = max(width, height)
    if longest > MAX_SAMPLE_EDGE:
        scale = MAX_SAMPLE_EDGE / longest
        target = (max(1, round(width * scale)), max(1, round(height * scale)))
        rgb = rgb.resize(target, Image.Resampling.BOX)
    return rgb


def extract_palette(image: Image.Image) -> dict[str, Any]:
    """Extract 4 ordered `#rrggbb` colors and mean Rec. 709 relative luminance from a PIL Image."""
    small = _downsample_image(image)
    raw = small.tobytes()
    total = len(raw) // 3
    if total == 0:
        raise ValueError('Image contains no pixels')

    lin_lut = _LINEAR_LUT
    lum_sum = 0.0
    bins: dict[tuple[int, int, int], list[int]] = {}
    for i in range(0, len(raw), 3):
        r = raw[i]
        g = raw[i + 1]
        b = raw[i + 2]
        lum_sum += 0.2126 * lin_lut[r] + 0.7152 * lin_lut[g] + 0.0722 * lin_lut[b]
        key = (r >> 3, g >> 3, b >> 3)
        entry = bins.get(key)
        if entry is None:
            bins[key] = [1, r, g, b]
        else:
            entry[0] += 1
            entry[1] += r
            entry[2] += g
            entry[3] += b

    mean_luminance = round(max(0.0, min(1.0, lum_sum / total)), 4)

    # Exact OKLab centroid per 5-bit RGB histogram cell, sorted deterministically.
    points: list[tuple[float, tuple[float, float, float], tuple[int, int, int]]] = []
    for key in sorted(bins.keys()):
        cnt, sr, sg, sb = bins[key]
        lab = rgb_to_oklab(sr / cnt, sg / cnt, sb / cnt)
        points.append((cnt / total, lab, key))
    points.sort(key=lambda item: (-item[0], item[2]))

    # Deterministic weighted farthest-point initialization for micro-clustering.
    k_count = min(MICRO_CLUSTERS, len(points))
    centers: list[tuple[float, float, float]] = [points[0][1]]
    used = {0}
    min_d2 = [_weighted_distance_sq(pt[1], centers[0]) for pt in points]
    for _ in range(1, k_count):
        best_idx = -1
        best_score = -1.0
        for idx, (weight, _, _) in enumerate(points):
            if idx in used:
                continue
            score = min_d2[idx] * (weight ** 0.25)
            if score > best_score:
                best_score = score
                best_idx = idx
        used.add(best_idx)
        center = points[best_idx][1]
        centers.append(center)
        for idx, (_, lab, _) in enumerate(points):
            d2 = _weighted_distance_sq(lab, center)
            if d2 < min_d2[idx]:
                min_d2[idx] = d2

    # Deterministic weighted Lloyd k-means in chroma-weighted OKLab space.
    cw2 = CHROMA_WEIGHT * CHROMA_WEIGHT
    assignments = [-1] * len(points)
    for _ in range(KMEANS_MAX_ITERATIONS):
        changed = False
        sum_w = [0.0] * k_count
        sum_L = [0.0] * k_count
        sum_a = [0.0] * k_count
        sum_b = [0.0] * k_count
        for idx, (weight, lab, _) in enumerate(points):
            pL, pa, pb = lab
            best_k = 0
            cL, ca, cb = centers[0]
            dL, da, db = pL - cL, pa - ca, pb - cb
            best_d = dL * dL + (da * da + db * db) * cw2
            for k in range(1, k_count):
                cL, ca, cb = centers[k]
                dL, da, db = pL - cL, pa - ca, pb - cb
                d = dL * dL + (da * da + db * db) * cw2
                if d < best_d:
                    best_d = d
                    best_k = k
            if assignments[idx] != best_k:
                assignments[idx] = best_k
                changed = True
            sum_w[best_k] += weight
            sum_L[best_k] += weight * pL
            sum_a[best_k] += weight * pa
            sum_b[best_k] += weight * pb
        for k in range(k_count):
            w_k = sum_w[k]
            if w_k > 0.0:
                centers[k] = (sum_L[k] / w_k, sum_a[k] / w_k, sum_b[k] / w_k)
        if not changed:
            break

    clusters: list[dict[str, Any]] = []
    cluster_weights = [0.0] * k_count
    for idx, (weight, _, _) in enumerate(points):
        cluster_weights[assignments[idx]] += weight
    for k in range(k_count):
        w_c = cluster_weights[k]
        if w_c > 0.0:
            lab = centers[k]
            clusters.append({
                'w': w_c,
                'lab': lab,
                'C': math.hypot(lab[1], lab[2]),
                'hex': oklab_to_hex(*lab),
            })
    clusters.sort(key=lambda c: (-c['w'], c['lab'], c['hex']))

    chosen: list[dict[str, Any]] = [clusters[0]]

    def min_dist_to_chosen(cand: dict[str, Any]) -> float:
        return min(_weighted_distance(cand['lab'], sel['lab']) for sel in chosen)

    def pick(score_fn, min_w: float, min_d: float) -> dict[str, Any] | None:
        # Paired fallback tiers keep delicate features (e.g. pencil strokes) distinct
        # while preventing tiny noise specks from beating substantial painted regions.
        tiers = (
            (min_d, min_w),
            (min_d * 0.72, min_w),
            (min_d * 0.72, min_w * 0.15),
            (min_d * 0.42, min_w * 0.15),
            (min_d * 0.42, 0.0),
            (0.0, 0.0),
        )
        for thresh_d, thresh_w in tiers:
            best: dict[str, Any] | None = None
            best_score = -1.0
            for cand in clusters:
                if cand in chosen:
                    continue
                if cand['w'] < thresh_w:
                    continue
                md = min_dist_to_chosen(cand)
                if md < thresh_d:
                    continue
                score = score_fn(cand, md)
                if score > best_score:
                    best_score = score
                    best = cand
            if best is not None:
                return best
        return None

    # Role 2: Tonal opposite (luminous highlight if anchor is dark/mid; deep ground if anchor is light).
    if chosen[0]['lab'][0] < 0.62:
        c2 = pick(
            lambda c, md: (c['lab'][0] ** 1.3) * (min(c['w'], 0.15) ** 0.25) * (0.4 + md),
            min_w=0.015,
            min_d=0.18,
        )
    else:
        c2 = pick(
            lambda c, md: ((1.0 - c['lab'][0]) ** 1.3) * (min(c['w'], 0.15) ** 0.25) * (0.4 + md),
            min_w=0.015,
            min_d=0.18,
        )
    if c2 is not None:
        chosen.append(c2)

    # Role 3: Signature pop of color (high chroma with real visual presence).
    c3 = pick(
        lambda c, md: ((c['C'] + 0.01) ** 1.25) * (min(c['w'], 0.12) ** 0.38) * (0.4 + md),
        min_w=0.007,
        min_d=0.16,
    )
    if c3 is not None:
        chosen.append(c3)

    # Role 4: Distinct counterpoint filling the largest remaining tonal/hue gap.
    has_dark = any(sel['lab'][0] < 0.36 for sel in chosen)
    has_light = any(sel['lab'][0] > 0.72 for sel in chosen)

    def counterpoint_score(c: dict[str, Any], md: float) -> float:
        bonus = 1.0
        if not has_dark and c['lab'][0] < 0.40:
            bonus *= 1.3
        elif not has_light and c['lab'][0] > 0.72:
            bonus *= 1.3
        min_ab = min(
            math.hypot(c['lab'][1] - sel['lab'][1], c['lab'][2] - sel['lab'][2])
            for sel in chosen
        )
        return (md ** 1.2) * (min(c['w'], 0.15) ** 0.30) * (0.6 + 5.0 * min_ab) * bonus

    c4 = pick(counterpoint_score, min_w=0.012, min_d=0.14)
    if c4 is not None:
        chosen.append(c4)

    # Fallback for ultra-simple synthetic images with fewer than 4 distinct pixel clusters.
    while len(chosen) < 4:
        chosen.append(chosen[-1])

    # Order deterministically from deepest ground to brightest light in OKLab lightness.
    chosen.sort(key=lambda c: (c['lab'][0], c['C'], c['hex']))
    return {
        'colors': [c['hex'] for c in chosen],
        'luminance': mean_luminance,
    }


def extract_palette_from_file(path: Path) -> dict[str, Any]:
    """Open an artwork file and extract its palette and luminance."""
    with Image.open(path) as image:
        return extract_palette(image)


def read_catalog_image_names(catalog_path: Path = DEFAULT_CATALOG) -> list[str]:
    """Read exact `Painting.imageName` values from `PaintingData.swift` in catalog order."""
    text = catalog_path.read_text(encoding='utf-8')
    names = re.findall(r'imageName:\s*"([^"]+)"', text)
    painting_count = text.count('Painting(title:')
    if not names or len(names) != painting_count:
        raise ValueError(
            f'Expected {painting_count} imageName entries in {catalog_path}, found {len(names)}'
        )
    if len(set(names)) != len(names):
        raise ValueError(f'Duplicate imageName values found in {catalog_path}')
    return names


def card_image_path(artworks_dir: Path, image_name: str) -> Path:
    """Resolve the shipped `-card.jpg` path for a `Painting.imageName`."""
    resource = image_name.replace('/', '_')
    return artworks_dir / f'{resource}-card.jpg'


def validate_pigments(data: dict[str, Any], expected_names: list[str] | None = None) -> None:
    """Validate the plain JSON structure and values of a Pigments mapping."""
    if not isinstance(data, dict):
        raise ValueError('Pigments root must be a JSON object')
    if expected_names is not None and list(data.keys()) != expected_names:
        raise ValueError('Pigments keys do not match PaintingData.swift imageName list')
    for name, entry in data.items():
        if not isinstance(entry, dict) or set(entry.keys()) != {'colors', 'luminance'}:
            raise ValueError(f'{name}: entry must have exact keys "colors" and "luminance"')
        colors = entry['colors']
        if not isinstance(colors, list) or len(colors) != 4:
            raise ValueError(f'{name}: colors must be a list of 4 hex strings')
        for color in colors:
            if not isinstance(color, str) or not HEX_COLOR_RE.match(color):
                raise ValueError(f'{name}: invalid hex color {color!r}')
        luminance = entry['luminance']
        if isinstance(luminance, bool) or not isinstance(luminance, (int, float)):
            raise ValueError(f'{name}: luminance must be a number')
        if not (0.0 <= float(luminance) <= 1.0):
            raise ValueError(f'{name}: luminance {luminance} out of [0.0, 1.0]')


def generate_pigments(
    catalog_path: Path = DEFAULT_CATALOG,
    artworks_dir: Path = DEFAULT_ARTWORKS,
) -> dict[str, dict[str, Any]]:
    """Generate the full Pigments dictionary for every painting in `PaintingData.swift`."""
    names = read_catalog_image_names(catalog_path)
    result: dict[str, dict[str, Any]] = {}
    for name in names:
        path = card_image_path(artworks_dir, name)
        if not path.is_file():
            raise FileNotFoundError(
                f'Missing card artwork for {name}: {path} (run Tools/Art/prepare.py)'
            )
        result[name] = extract_palette_from_file(path)
    validate_pigments(result, expected_names=names)
    return result


def format_pigments_json(data: dict[str, dict[str, Any]]) -> str:
    """Serialize pigments to deterministic, human-readable JSON."""
    return json.dumps(data, indent=2) + '\n'


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description='Generate or verify Gallery Glow/Pigments.json from shipped card artworks.'
    )
    parser.add_argument(
        '--check',
        action='store_true',
        help='Verify that the output file matches freshly generated pigments without writing.',
    )
    parser.add_argument('--catalog', type=Path, default=DEFAULT_CATALOG)
    parser.add_argument('--artworks', type=Path, default=DEFAULT_ARTWORKS)
    parser.add_argument('--output', type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args(argv)

    pigments = generate_pigments(catalog_path=args.catalog, artworks_dir=args.artworks)
    expected_text = format_pigments_json(pigments)

    if args.check:
        if not args.output.is_file():
            print(
                f'Missing {args.output}; regenerate with python3 Tools/Art/pigments.py',
                file=sys.stderr,
            )
            return 1
        actual_text = args.output.read_text(encoding='utf-8')
        try:
            actual_data = json.loads(actual_text)
            validate_pigments(actual_data, expected_names=list(pigments.keys()))
        except (json.JSONDecodeError, ValueError) as exc:
            print(f'Invalid {args.output}: {exc}', file=sys.stderr)
            return 1
        if actual_text != expected_text:
            print(
                f'{args.output} is out of date; regenerate with python3 Tools/Art/pigments.py',
                file=sys.stderr,
            )
            return 1
        print(f'Verified {len(pigments)} painting palettes in {args.output.name}.')
        return 0

    args.output.write_text(expected_text, encoding='utf-8')
    print(f'Generated {len(pigments)} painting palettes in {args.output.name}.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())

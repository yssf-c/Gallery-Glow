#!/usr/bin/env python3
"""Unit and integration tests for Tools/Art/pigments.py."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pigments  # noqa: E402


def _hex_to_oklab(hex_color: str) -> tuple[float, float, float]:
    r = int(hex_color[1:3], 16)
    g = int(hex_color[3:5], 16)
    b = int(hex_color[5:7], 16)
    return pigments.rgb_to_oklab(r, g, b)


def _banded_image(size: tuple[int, int], bands: list[tuple[float, tuple[int, int, int]]]) -> Image.Image:
    """Create a horizontal-band RGB image where each band gets its requested fraction of height."""
    width, height = size
    image = Image.new('RGB', (width, height), bands[-1][1])
    pixels = image.load()
    y = 0
    for idx, (fraction, color) in enumerate(bands):
        next_y = height if idx == len(bands) - 1 else min(height, y + round(height * fraction))
        for row in range(y, next_y):
            for col in range(width):
                pixels[col, row] = color
        y = next_y
    return image


class ColorMathTests(unittest.TestCase):
    def test_oklab_roundtrip_accuracy(self) -> None:
        samples = [
            (0, 0, 0),
            (255, 255, 255),
            (128, 128, 128),
            (220, 40, 35),
            (32, 160, 72),
            (38, 92, 198),
            (230, 210, 95),
            (32, 46, 46),
            (185, 128, 75),
        ]
        for rgb in samples:
            lab = pigments.rgb_to_oklab(*rgb)
            roundtripped = pigments.oklab_to_rgb(*lab)
            for orig, out in zip(rgb, roundtripped):
                self.assertLessEqual(abs(orig - out), 1, f'{rgb} -> {lab} -> {roundtripped}')

    def test_out_of_gamut_oklab_clamps_cleanly(self) -> None:
        hex_color = pigments.oklab_to_hex(0.7, 0.45, 0.45)
        self.assertRegex(hex_color, pigments.HEX_COLOR_RE)

    def test_oklab_distance_properties(self) -> None:
        black = pigments.rgb_to_oklab(0, 0, 0)
        white = pigments.rgb_to_oklab(255, 255, 255)
        dark_gray = pigments.rgb_to_oklab(30, 30, 30)
        self.assertEqual(pigments.oklab_distance(black, black), 0.0)
        self.assertAlmostEqual(
            pigments.oklab_distance(black, white),
            pigments.oklab_distance(white, black),
            places=12,
        )
        self.assertGreater(pigments.oklab_distance(black, white), 0.99)
        self.assertLess(pigments.oklab_distance(black, dark_gray), pigments.oklab_distance(black, white))


class SyntheticExtractionTests(unittest.TestCase):
    def test_luminance_extremes_and_midpoint(self) -> None:
        black = pigments.extract_palette(Image.new('RGB', (64, 64), (0, 0, 0)))
        white = pigments.extract_palette(Image.new('RGB', (64, 64), (255, 255, 255)))
        split = pigments.extract_palette(
            _banded_image((100, 100), [(0.5, (0, 0, 0)), (0.5, (255, 255, 255))])
        )
        self.assertEqual(black['luminance'], 0.0)
        self.assertEqual(white['luminance'], 1.0)
        self.assertAlmostEqual(split['luminance'], 0.5, places=3)

    def test_extracts_ground_light_pop_and_counterpoint_ordered(self) -> None:
        # 55% deep slate ground, 25% warm cream light, 15% olive midtone, 5% crimson pop.
        ground = (24, 38, 42)
        olive = (92, 114, 70)
        crimson = (186, 48, 42)
        cream = (234, 224, 198)
        image = _banded_image(
            (200, 200),
            [(0.55, ground), (0.15, olive), (0.05, crimson), (0.25, cream)],
        )
        result = pigments.extract_palette(image)
        colors = result['colors']
        self.assertEqual(len(colors), 4)
        self.assertEqual(len(set(colors)), 4)

        extracted_labs = [_hex_to_oklab(c) for c in colors]
        # Verify strictly ordered dark-to-light in OKLab L.
        lightnesses = [lab[0] for lab in extracted_labs]
        self.assertEqual(lightnesses, sorted(lightnesses))

        # Verify each of the 4 intentional pigments is faithfully represented.
        for expected_rgb in (ground, olive, crimson, cream):
            expected_lab = pigments.rgb_to_oklab(*expected_rgb)
            nearest = min(pigments.oklab_distance(expected_lab, lab) for lab in extracted_labs)
            self.assertLess(nearest, 0.06, f'Expected pigment {expected_rgb} missing from {colors}')

    def test_ignores_thin_scanner_border(self) -> None:
        # 2px white frame around a 200x200 mid-tone painting should not leak #ffffff.
        image = Image.new('RGB', (200, 200), (255, 255, 255))
        inner = _banded_image(
            (196, 196),
            [(0.4, (45, 58, 72)), (0.3, (122, 92, 66)), (0.2, (112, 134, 152)), (0.1, (190, 178, 158))],
        )
        image.paste(inner, (2, 2))
        result = pigments.extract_palette(image)
        for hex_color in result['colors']:
            self.assertLess(_hex_to_oklab(hex_color)[0], 0.90, f'White border leaked into {result}')

    def test_edge_case_images(self) -> None:
        cases = [
            Image.new('RGB', (64, 64), (110, 75, 45)),  # 1 solid color
            _banded_image((64, 64), [(0.7, (30, 40, 50)), (0.3, (200, 190, 170))]),  # 2 colors
            Image.new('RGB', (8, 8), (80, 120, 140)),  # tiny
            Image.new('RGB', (1, 1), (42, 84, 126)),  # 1x1 pixel
            Image.new('L', (64, 64), 128),  # grayscale
            Image.new('RGBA', (64, 64), (90, 130, 110, 255)),  # RGBA
        ]
        for img in cases:
            result = pigments.extract_palette(img)
            pigments.validate_pigments({'test/case': result})

    def test_deterministic_repeated_extraction(self) -> None:
        image = _banded_image(
            (180, 120),
            [(0.42, (35, 44, 52)), (0.28, (148, 112, 74)), (0.12, (168, 62, 48)), (0.18, (226, 214, 184))],
        )
        first = pigments.extract_palette(image)
        second = pigments.extract_palette(image)
        self.assertEqual(first, second)


class CLICheckTests(unittest.TestCase):
    def test_cli_generate_and_check_roundtrip(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            catalog = root / 'PaintingData.swift'
            artworks = root / 'Artworks'
            output = root / 'Pigments.json'
            artworks.mkdir()

            catalog.write_text(
                'Painting(title: "Test One", year: 1890, artistName: "A", '
                'imageName: "Artist/Test_One", description: "D", aspectRatio: 200.0 / 100.0)\n',
                encoding='utf-8',
            )
            sample = _banded_image(
                (200, 100),
                [(0.45, (30, 40, 48)), (0.25, (140, 96, 62)), (0.10, (176, 54, 44)), (0.20, (228, 218, 192))],
            )
            sample.save(artworks / 'Artist_Test_One-card.jpg', quality=92)

            # Missing output fails --check without creating the file.
            self.assertNotEqual(
                pigments.main(['--check', '--catalog', str(catalog), '--artworks', str(artworks), '--output', str(output)]),
                0,
            )
            self.assertFalse(output.exists())

            # Generate succeeds and passes --check.
            self.assertEqual(
                pigments.main(['--catalog', str(catalog), '--artworks', str(artworks), '--output', str(output)]),
                0,
            )
            self.assertTrue(output.is_file())
            self.assertEqual(
                pigments.main(['--check', '--catalog', str(catalog), '--artworks', str(artworks), '--output', str(output)]),
                0,
            )

            # Mutating output causes --check to fail without overwriting it.
            original = output.read_text(encoding='utf-8')
            mutated = json.loads(original)
            mutated['Artist/Test_One']['colors'][0] = '#000000'
            mutated_text = json.dumps(mutated, indent=2) + '\n'
            output.write_text(mutated_text, encoding='utf-8')

            self.assertNotEqual(
                pigments.main(['--check', '--catalog', str(catalog), '--artworks', str(artworks), '--output', str(output)]),
                0,
            )
            self.assertEqual(output.read_text(encoding='utf-8'), mutated_text)

    def test_determinism_across_hash_seeds(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            catalog = root / 'PaintingData.swift'
            artworks = root / 'Artworks'
            out1 = root / 'p1.json'
            out2 = root / 'p2.json'
            artworks.mkdir()

            catalog.write_text(
                'Painting(title: "Hash Test", year: 1891, artistName: "A", '
                'imageName: "Artist/Hash_Test", description: "D", aspectRatio: 160.0 / 100.0)\n',
                encoding='utf-8',
            )
            _banded_image(
                (160, 100),
                [(0.4, (40, 52, 60)), (0.3, (118, 94, 58)), (0.15, (86, 128, 122)), (0.15, (220, 210, 186))],
            ).save(artworks / 'Artist_Hash_Test-card.jpg', quality=90)

            script = str(Path(__file__).resolve().parent / 'pigments.py')
            for seed, out in (('1', out1), ('99991', out2)):
                env = dict(os.environ, PYTHONHASHSEED=seed)
                proc = subprocess.run(
                    [sys.executable, script, '--catalog', str(catalog), '--artworks', str(artworks), '--output', str(out)],
                    env=env,
                    check=True,
                    capture_output=True,
                    text=True,
                )
                self.assertEqual(proc.returncode, 0)
            self.assertEqual(out1.read_bytes(), out2.read_bytes())


class ShippedCatalogIntegrationTests(unittest.TestCase):
    def test_shipped_pigments_json_matches_check(self) -> None:
        self.assertEqual(pigments.main(['--check']), 0)

    def test_shipped_pigments_schema_distinctness_and_ordering(self) -> None:
        expected_names = pigments.read_catalog_image_names()
        data = json.loads(pigments.DEFAULT_OUTPUT.read_text(encoding='utf-8'))
        pigments.validate_pigments(data, expected_names=expected_names)
        self.assertEqual(len(data), len(expected_names))

        for name, entry in data.items():
            colors = entry['colors']
            self.assertEqual(len(set(colors)), 4, f'{name}: expected 4 distinct colors, got {colors}')
            labs = [_hex_to_oklab(c) for c in colors]
            lightnesses = [lab[0] for lab in labs]
            # Strictly ordered from dark to light (allow tiny quantization rounding at 8-bit hex boundary).
            for prev_l, next_l in zip(lightnesses, lightnesses[1:]):
                self.assertLessEqual(prev_l, next_l + 0.005, f'{name}: colors not ordered by lightness: {colors}')
            min_pair_dist = min(
                pigments.oklab_distance(labs[i], labs[j])
                for i in range(4)
                for j in range(i + 1, 4)
            )
            self.assertGreaterEqual(
                min_pair_dist,
                0.06,
                f'{name}: colors too close in OKLab (min DE={min_pair_dist:.3f}): {colors}',
            )

        # Qualitative luminance sanity checks across known dark vs luminous paintings.
        self.assertLess(
            data['Hopper/Nighthawks']['luminance'],
            data['Lane/Becalmed_off_Halfway_Rock']['luminance'],
        )
        self.assertLess(
            data['Lane/Becalmed_off_Halfway_Rock']['luminance'],
            data['Klimt/curled_up_girl_on_bed_1974.83.1']['luminance'],
        )


if __name__ == '__main__':
    unittest.main()

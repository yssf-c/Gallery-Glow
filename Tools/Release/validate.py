#!/usr/bin/env python3
"""Dependency-free checks for release links, asset references, and metadata."""
import json
import re
import shutil
import struct
import subprocess
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[2]
errors = []
class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs = []
        self.ids = set()
    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if 'id' in attrs:
            self.ids.add(attrs['id'])
        for key in ['href', 'src']:
            if attrs.get(key):
                self.refs.append(attrs[key])
        if 'srcset' in attrs:
            self.refs.extend(part.strip().split()[0] for part in attrs['srcset'].split(','))
        if tag == 'img' and 'alt' not in attrs:
            errors.append('Image missing alt text')

pages = {}
for path in (ROOT / 'docs').glob('*.html'):
    page = Page()
    page.feed(path.read_text())
    pages[path.resolve()] = page
for path, page in pages.items():
    for ref in page.refs:
        url = urlsplit(ref)
        if url.scheme or url.netloc or ref.startswith('//'):
            continue
        target = (path.parent / unquote(url.path)).resolve() if url.path else path
        if target.is_dir():
            target /= 'index.html'
        if not target.exists():
            errors.append(f'{path.name}: missing {ref}')
        elif url.fragment and target in pages and unquote(url.fragment) not in pages[target].ids:
            errors.append(f'{path.name}: missing anchor {ref}')

for path in (ROOT / 'Gallery Glow/Assets.xcassets').rglob('Contents.json'):
    contents = json.loads(path.read_text())
    for item in contents.get('images', []) + contents.get('layers', []):
        filename = item.get('filename')
        if filename and not (path.parent / filename).exists():
            errors.append(f'Missing asset: {path.parent / filename}')

# Every painting ships as a 4K master plus card and hero sizes in Artworks. A
# missing or undersized variant would silently fall back to decoding the master.
def jpeg_info(path):
    data = path.read_bytes()
    index = 2
    while index < len(data) - 9:
        marker, length = data[index + 1], struct.unpack('>H', data[index + 2:index + 4])[0]
        if marker in (0xC0, 0xC1, 0xC2):
            height, width = struct.unpack('>HH', data[index + 5:index + 9])
            return width, height, marker == 0xC2
        index += 2 + length
    raise ValueError(f'Not a JPEG: {path}')

artworks = ROOT / 'Gallery Glow/Artworks'
catalog = (ROOT / 'Gallery Glow/PaintingData.swift').read_text()
paintings = re.findall(r'imageName: "([^"]+)", description: "[^"]+", aspectRatio: (\d+)\.0 / (\d+)\.0', catalog)
if not paintings or len(paintings) != catalog.count('Painting(title:'):
    errors.append('Every Painting needs an aspectRatio written as width.0 / height.0')
for name, width, height in paintings:
    sizes = {}
    resource = name.replace('/', '_')
    for suffix in ['', '-card', '-hero']:
        path = artworks / f'{resource}{suffix}.jpg'
        if not path.exists():
            errors.append(f'{name}{suffix}: missing {path.name}; run Tools/Art/prepare.py')
            continue
        *sizes[suffix], progressive = jpeg_info(path)
        if progressive:
            errors.append(f'{name}{suffix}: progressive JPEGs decode slowly; use baseline')
    if '' in sizes and sizes[''] != [int(width), int(height)]:
        errors.append(f'{name}: aspectRatio does not match the {sizes[""]} master')
    if '-card' in sizes and sizes['-card'][1] < 576:
        errors.append(f'{name}: card is too small')
    if '-hero' in sizes and (sizes['-hero'][0] < 1920 or sizes['-hero'][1] < 1088):
        errors.append(f'{name}: hero is too small')
    for prefix in ['', 'featured_']:
        if not (ROOT / 'Gallery Shelf/TopShelfImages' / f'{prefix}{resource}.jpg').exists():
            errors.append(f'{name}: missing {prefix or "standard "}Top Shelf card')

# Color transitions use a generated manifest so Apple TV never has to
# sample image pixels during playback. This check needs no image libraries.
pigments = json.loads((ROOT / 'Gallery Glow/Pigments.json').read_text())
if set(pigments) != {name for name, *_ in paintings}:
    errors.append('Regenerate Pigments.json with Tools/Art/pigments.py')
for name, sample in pigments.items():
    colors = sample.get('colors', [])
    light = sample.get('luminance')
    if (len(colors) != 4 or len(set(colors)) != 4
            or not all(re.fullmatch('#[0-9a-f]{6}', color) for color in colors)
            or not isinstance(light, (float, int)) or not 0 <= light <= 1):
        errors.append(f'{name}: invalid palette or luminance')

cases = json.loads((ROOT / 'Gallery Glow/Cases.json').read_text())['cases']
if {p.name for p in (ROOT / 'Gallery Glow/Clues').glob('*.jpg')} != {f"Clue-{c['id']}.jpg" for c in cases}:
    errors.append('Check the mystery crops with Tools/Art/clues.py')

# Each Blank Canvas painting has its strokes and a preview, made by Tools/Canvas/paint.sh.
canvases = ROOT / 'Gallery Glow/Canvases'
offered = re.search(r'static let paintings: \[Painting\] = \[(.*?)\]', (ROOT / 'Gallery Glow/StrokeFilm.swift').read_text(), re.S)
offered = re.findall(r'"([^"]+)"', offered[1]) if offered else []
if not offered or not set(offered) <= {name for name, *_ in paintings}:
    errors.append('Blank Canvas offers a painting that is not in the catalog')
if {p.name for p in canvases.iterdir()} != {'Canvas_Brush.bin'} | {
        f'Canvas_{name.replace("/", "_")}.{kind}' for name in offered for kind in ['bin', 'jpg']}:
    errors.append('Check the stroke files with Tools/Canvas/paint.sh')
for path in canvases.glob('*.bin'):
    if path.name != 'Canvas_Brush.bin' and (path.read_bytes()[:4] != b'GGBC' or path.stat().st_size > 5_000_000):
        errors.append(f'{path.name}: not a stroke file, or too large')

# The color atlas is generated from the catalog, its palettes and the images in
# docs/anatomy.html. Node is on the CI runner; without it, say what was skipped.
if shutil.which('node'):
    atlas = subprocess.run(['node', ROOT / 'Tools/Atlas/build.mjs', '--check'], capture_output=True, text=True)
    if atlas.returncode:
        errors.append(atlas.stderr.strip())
    # "Where is this?" shares its cases with the app.
    game = subprocess.run(['node', ROOT / 'Tools/Where/build.mjs', '--check'], capture_output=True, text=True)
    if game.returncode:
        errors.append(game.stderr.strip())
else:
    print('Skipped the color atlas and game checks: node is not installed.')

# Profiles for forthcoming artwork may be present before the catalog changes.
profiles = json.loads((ROOT / 'Tools/LivingArt/profiles.json').read_text())
recipes = json.loads((ROOT / 'Gallery Glow/LivingArt.json').read_text())
if recipes != {name: {k: profile[k] for k in ('id', 'horizon', 'center', 'travel')}
               for name, profile in profiles.items()}:
    errors.append('Regenerate LivingArt.json with Tools/LivingArt/generate.py')
for name in re.findall(r'imageName: "([^"]+)"', catalog):
    if name not in recipes:
        errors.append(f'Missing Live profile for {name}')
for recipe in recipes.values():
    mask = ROOT / 'Gallery Glow' / f"Flow{recipe['id']}.png"
    if not mask.exists() or mask.read_bytes()[16:24] != struct.pack('>II', 1800, 1020):
        errors.append(f'Missing or incorrectly sized motion mask: {mask.name}')

# Every file here ships in the app, so nothing may be left over from a rename.
expected = {f'{name.replace("/", "_")}{suffix}.jpg' for name, *_ in paintings for suffix in ['', '-card', '-hero']}
for path in sorted(artworks.glob('*')):
    if path.name not in expected and not path.name.startswith('.'):
        errors.append(f'{path.name}: not used by any Painting')

project = (ROOT / 'Gallery Glow.xcodeproj/project.pbxproj').read_text()
versions = set(re.findall(r'CURRENT_PROJECT_VERSION = (\d+);', project))
if len(versions) != 1:
    errors.append('App, extension and test build numbers must match')
if len(set(re.findall(r'MARKETING_VERSION = ([\d.]+);', project))) != 1:
    errors.append('App, extension and test versions must match')
manager = (ROOT / 'Gallery Glow/PurchaseManager.swift').read_text()
product_id = re.search(r'lifetimeProductID = "([^"]+)"', manager).group(1)
storekit = json.loads((ROOT / 'Gallery GlowTests/GalleryGlow.storekit').read_text())
if not any(p['productID'] == product_id and p['type'] == 'NonConsumable' for p in storekit['products']):
    errors.append('StoreKit test configuration must include the live non-consumable product ID')
for path in [ROOT / 'README.md', ROOT / 'app-store-assets/metadata.md', *pages.keys()]:
    if re.search(r'youssef2430\.github\.io|github\.com/Youssef2430', path.read_text(), re.I):
        errors.append(f'Outdated website/repository URL: {path.relative_to(ROOT)}')

screens = list((ROOT / 'app-store-assets/release-1.1-9').glob('*.png'))
if len(screens) != 8:
    errors.append('Expected eight current App Store screenshots')
for path in screens:
    data = path.read_bytes()
    if data[:8] != b'\x89PNG\r\n\x1a\n' or struct.unpack('>II', data[16:24]) != (3840, 2160):
        errors.append(f'{path.name}: expected a 3840 x 2160 PNG')

# tvOS requires opaque backgrounds and banners, but genuine alpha in depth layers.
brand = ROOT / 'Gallery Glow/Assets.xcassets/App Icon & Top Shelf Image.brandassets'
for folder in ('Top Shelf Image', 'Top Shelf Image Wide'):
    directory = brand / (folder + '.imageset')
    images = json.loads((directory / 'Contents.json').read_text())['images']
    width = 2320 if folder.endswith('Wide') else 1920
    if sorted(entry['scale'] for entry in images) != ['1x', '2x']:
        errors.append(f'{folder}: expected 1x and 2x banners')
    for entry in images:
        path = directory / entry['filename']
        scale = int(entry['scale'][0])
        if not path.exists() or jpeg_info(path) != (width * scale, 720 * scale, False):
            errors.append(f'Missing or incorrect opaque banner: {path.name}')
for path in brand.rglob('*.png'):
    match = re.search(r'(\d+)x(\d+)(?:@(\d)x)?\.png$', path.name)
    if not match:
        errors.append(f'Unrecognized brand asset size: {path.name}')
        continue
    width, height, scale = int(match[1]), int(match[2]), int(match[3] or 1)
    data = path.read_bytes()
    if struct.unpack('>II', data[16:24]) != (width * scale, height * scale):
        errors.append(f'Incorrect brand asset dimensions: {path.name}')
    expected_color_type = 6 if path.name.startswith(('front-', 'middle-')) else 2
    if data[25] != expected_color_type:
        errors.append(f'Incorrect transparency for {path.name}')

if errors:
    raise SystemExit('\n'.join(errors))
print(f'Validated {len(pages)} pages, {len(paintings)} paintings, local links, asset references, build versions, product ID, and {len(screens)} screenshots.')

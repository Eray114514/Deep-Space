"""Repack the two CC0 Poly Haven floor scans for D04. Run with Python + Pillow."""
from pathlib import Path
from urllib.request import Request, urlopen

from PIL import Image

ROOT = Path(__file__).resolve().parents[4]
CACHE = ROOT / 'assets-src/zhenhai/scans'
OUT = ROOT / 'assets/zhenhai'


def scan(asset, layer):
    name = f'{asset}_{layer}_2k.jpg'
    path = CACHE / name
    if not path.exists():
        url = f'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/2k/{asset}/{name}'
        with urlopen(Request(url, headers={'User-Agent': 'Deep Space game art'}), timeout=60) as response:
            path.write_bytes(response.read())
    return Image.open(path)


def remap(image, centre, scale):
    return image.convert('L').point(lambda x: 128 + (x-centre)*scale)


if __name__ == '__main__':
    CACHE.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    surface = 'hangar_concrete_floor'
    tone = remap(scan(surface, 'diff'), 49, 5)
    rough = remap(scan(surface, 'rough'), 197, 5)
    chipped = remap(scan('concrete_floor_painted', 'diff'), 75, 1.95)
    Image.merge('RGB', (tone, rough, chipped)).save(OUT / 'deck.jpg', quality=89, subsampling=0)
    normal = scan(surface, 'nor_gl').resize((1024, 1024), Image.Resampling.LANCZOS)
    normal.save(OUT / 'deck-normal.jpg', quality=94, subsampling=0)

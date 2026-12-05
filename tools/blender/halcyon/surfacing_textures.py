"""Convert ambientCG CC0 sets into HALCYON's interior detail textures.

    uv run --no-project --with numpy --with pillow python tools/blender/halcyon/surfacing_textures.py <dir>

<dir> holds each set extracted from https://ambientcg.com/get?file=<id>_2K-JPG.zip into <dir>/<id>/.

Each set becomes two 1K files in assets/halcyon/surfacing/:
  <name>-detail.jpg  grey albedo detail, mean linear value 0.80 (the game
                     multiplies it by the palette colour, divided by 0.80)
  <name>-normal.jpg  OpenGL tangent-space normal
Colour lives in the palette, so a set only has to carry the texture of the
surface: grain, tread, pores. A set flagged `hue` (timber) also keeps how its
colour varies about its own mean, each channel normalised to 0.80, so figure
and sapwood survive the palette multiply. Sets whose source folder is absent
are skipped. Sources are listed in assets/halcyon/surfacing/SOURCES.md.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

SETS = {
    # name: (ambientCG id, multiply ambient occlusion into the detail, detail contrast)
    'deck-coating': ('Rubber004', False, 0.55),
    'tread-plate': ('DiamondPlate008C', True, 0.85),
    'panel-satin': ('Plastic010', False, 0.60),
    'leather-pad': ('Leather037', False, 0.70),
    'ceiling-matte': ('Plastic013A', False, 0.50),
    # habitation deck soft goods and joinery
    'wall-weave': ('Fabric030', True, 0.85),
    'carpet-loop': ('Carpet012', True, 0.60),
    'linen-weave': ('Fabric066', True, 0.70),
    'walnut': ('Wood026', False, 0.85, 'hue'),
}
SIZE = 1024
MEAN = 0.80


def srgb_to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(c):
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)


def load(path):
    return Image.open(path).convert('RGB').resize((SIZE, SIZE), Image.LANCZOS)


def main(src):
    out = Path(__file__).resolve().parents[3] / 'assets' / 'halcyon' / 'surfacing'
    out.mkdir(parents=True, exist_ok=True)
    for name, (aid, use_ao, contrast, *flags) in SETS.items():
        base = Path(src) / aid / f'{aid}_2K-JPG'
        if not Path(f'{base}_Color.jpg').exists():
            print(name, aid, 'source missing, skipped')
            continue
        rgb = srgb_to_linear(np.asarray(load(f'{base}_Color.jpg'), np.float32) / 255)
        lum = rgb @ np.array([0.2126, 0.7152, 0.0722], np.float32)
        if use_ao:
            ao = np.asarray(load(f'{base}_AmbientOcclusion.jpg'), np.float32)[..., 0] / 255
            lum = lum * (0.35 + 0.65 * ao)
            rgb = rgb * (0.35 + 0.65 * ao)[..., None]
        if 'hue' in flags:
            rel = rgb / np.maximum(rgb.reshape(-1, 3).mean(0), 1e-4)
            detail = np.clip(MEAN * (1 + (rel - 1) * contrast), 0, 1)
            Image.fromarray((linear_to_srgb(detail) * 255 + 0.5).astype(np.uint8)).save(
                out / f'{name}-detail.jpg', quality=92)
        else:
            rel = lum / max(lum.mean(), 1e-4)
            detail = np.clip(MEAN * (1 + (rel - 1) * contrast), 0, 1)
            grey = (linear_to_srgb(detail) * 255 + 0.5).astype(np.uint8)
            Image.fromarray(np.stack([grey] * 3, -1)).save(out / f'{name}-detail.jpg', quality=90)
        load(f'{base}_NormalGL.jpg').save(out / f'{name}-normal.jpg', quality=94)
        print(name, aid, 'mean', float(detail.mean()))


if __name__ == '__main__':
    main(sys.argv[1])

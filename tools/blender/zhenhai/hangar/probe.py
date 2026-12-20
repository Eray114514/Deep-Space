"""Reflection probe for berth D04.

One equirectangular panorama from over the pad, doors shut, lamps on. It is
prefiltered here for five roughness levels and the levels are stacked in one
512 x 512 Radiance file, so both render backends read it with plain bilinear
samples (src/station/zhenhai-hall.js holds the matching lookup).

Luminaires are rendered at their physical radiance, far above what the eye
adapted to the hall would call white: it is what makes the deck coating show
a pool of light under every high bay.
"""
import math

import bpy
import numpy as np

import stage

EYE = (0.0, 2.0, -104.0)
# stacked levels: (width, height, roughness); the first is the sharp render
LEVELS = [(512, 256, 0.06), (256, 128, 0.18), (128, 64, 0.35), (64, 32, 0.6), (32, 16, 1.0)]
ATLAS = 512
RADIANCE = {'lamp': 1500.0, 'beacon': 0.0, 'screen': 6.0}
CEILING = 600.0          # energy kept for the blurred levels
GLINT = 140.0            # what a lamp may reach in the sharp level


def _directions(w, h):
    """Unit vectors of a three.js equirectangular map, row 0 at the top."""
    u = (np.arange(w) + 0.5) / w
    v = (np.arange(h) + 0.5) / h
    phi = (u - 0.5) * 2 * math.pi           # u = atan2(z, x) / 2pi + 0.5
    theta = (0.5 - v) * math.pi             # elevation
    ct = np.cos(theta)[:, None]
    d = np.stack([ct * np.cos(phi)[None, :], np.repeat(np.sin(theta)[:, None], w, axis=1), ct * np.sin(phi)[None, :]], axis=-1)
    weight = np.repeat(np.cos(theta)[:, None], w, axis=1)
    return d.reshape(-1, 3).astype(np.float32), weight.ravel().astype(np.float32)


def _shrink(img, w, h):
    fh, fw = img.shape[0] // h, img.shape[1] // w
    return img[:h * fh, :w * fw].reshape(h, fh, w, fw, 3).mean(axis=(1, 3))


def _blur(src, w, h, roughness):
    """Convolve with the lobe a surface of this roughness reflects."""
    sh, sw = src.shape[:2]
    sd, sweight = _directions(sw, sh)
    od, _ = _directions(w, h)
    alpha = roughness * roughness
    power = max(1.0, (2.0 / (alpha * alpha) - 2.0) / 4.0)
    flat = src.reshape(-1, 3)
    out = np.empty((len(od), 3), np.float32)
    step = max(64, int(2.5e7 // len(sd)))
    for start in range(0, len(od), step):
        k = np.clip(od[start:start + step] @ sd.T, 0.0, 1.0)
        np.power(k, power, out=k)
        k *= sweight[None, :]
        out[start:start + step] = (k @ flat) / np.maximum(k.sum(axis=1, keepdims=True), 1e-9)
    return out.reshape(h, w, 3)


def _write_hdr(path, img):
    """Radiance RGBE, flat scanlines, rows top down. Blender's own writer
    clips a generated float image, so the file is written here."""
    h, w = img.shape[:2]
    top = img.max(axis=2)
    mantissa, exponent = np.frexp(top)
    scale = np.where(top > 1e-30, 255.0 / np.ldexp(1.0, exponent), 0.0)
    px = np.zeros((h, w, 4), np.uint8)
    px[:, :, :3] = np.clip(np.rint(img * scale[:, :, None]), 0, 255)
    px[:, :, 3] = np.where(top > 1e-30, exponent + 128, 0)
    if px[0, 0, 0] == 2 and px[0, 0, 1] == 2:
        px[0, 0, 0] = 3                      # must not read as a run length header
    with open(path, 'wb') as f:
        f.write(b'#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y %d +X %d\n' % (h, w))
        f.write(px.tobytes())


def render(scene, assets, out, draft, note):
    stage.setup_cycles(scene, 64 if draft else 256, denoise=True)
    saved = dict(stage.EMITTERS)
    stage.EMITTERS.update(RADIANCE)
    objects = [o for o in scene.objects if o.type == 'MESH' and 'finish' in o]
    stage.assign(objects, bake=False)
    stage.EMITTERS.update(saved)
    data = bpy.data.cameras.new('Probe')
    data.type = 'PANO'
    data.panorama_type = 'EQUIRECTANGULAR'
    data.clip_start = 0.05
    data.clip_end = 2000
    cam = bpy.data.objects.new('Probe', data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    cam.location = stage.G(EYE)
    cam.rotation_euler = stage.G((1, 0, 0)).to_track_quat('-Z', 'Y').to_euler()
    width = 1024 if draft else 2048
    scene.render.resolution_x, scene.render.resolution_y = width, width // 2
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'HDR'
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'
    scene.view_settings.exposure = 0.0
    raw = out / 'build'
    raw.mkdir(parents=True, exist_ok=True)
    path = str(raw / 'probe-raw.hdr')
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam)
    stage.assign(objects, bake=False)

    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    # Blender rows run bottom up; Cycles runs longitude to the camera's left.
    pano = np.ascontiguousarray(px.reshape(h, w, 4)[::-1, ::-1, :3])
    pano = np.clip(np.nan_to_num(pano), 0.0, CEILING)
    note('probe rendered', w, 'x', h, 'mean %.3f max %.1f' % (float(pano.mean()), float(pano.max())))

    atlas = np.zeros((ATLAS, ATLAS, 3), np.float32)
    row = 0
    previous = None
    for i, (lw, lh, rough) in enumerate(LEVELS):
        if i == 0:
            level = _shrink(np.minimum(pano, GLINT), lw, lh)
        else:
            source = _shrink(pano, 512, 256) if i == 1 else previous
            level = _blur(source, lw, lh, rough)
        atlas[row:row + lh, :lw] = level
        row += lh
        previous = level
        note('  probe level', i, lw, 'x', lh, 'roughness', rough, 'mean %.3f' % float(level.mean()))
    _write_hdr(assets / 'hangar-probe.hdr', atlas)
    note('wrote', assets / 'hangar-probe.hdr')

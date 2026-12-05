"""Overhead switch bridge, hung from the dorsal spine ahead of the pilot.

Game metres: +Y up, -Z forward. The panel face looks down and aft at the
pilot's eye; legends read upright with the head tipped back, so the top of
each legend is toward the stern. Four removable modules sit between finger
rails in a cast housing with a hand-hold at each end.
"""
from mathutils import Vector

from .cockpit_avionics import (Face, pitch, profile, hw_toggle, hw_guard, hw_rotary, hw_pot, hw_lamp, hw_dzus,
                               cap_screw, smooth_path)

ORIGIN = (0.0, 3.585, -8.36)
HALF_W = 0.60            # panel face half width
HALF_D = 0.175           # panel face half depth
MODULE = 0.286

MODULES = (
    ('ELEC', ('BAT 1', 'BAT 2', 'BUS TIE', 'EXT PWR'), ('btnGreen', 'btnGreen', 'btnWhite', None), 'guard', 150),
    ('DRIVE', ('IGN L', 'IGN R', 'PRIME', 'COOL'), ('btnGreen', 'btnGreen', None, 'btnAmber'), 'rotary', 60),
    ('CABIN', ('PRESS', 'O2', 'SCRUB', 'HEAT'), ('btnGreen', 'btnWhite', 'btnGreen', None), 'rotary', -40),
    ('LIGHTS', ('NAV', 'STROBE', 'LAND', 'DOME'), ('btnWhite', None, None, 'btnWhite'), 'pots', 20),
)


def housing(k, F):
    # (face y, face z): z < 0 is up into the casting.
    outline = [(-HALF_D - 0.030, 0.006), (HALF_D + 0.030, 0.006), (HALF_D + 0.046, -0.010), (HALF_D + 0.040, -0.060),
               (0.070, -0.150), (-0.140, -0.150), (-HALF_D - 0.046, -0.070), (-HALF_D - 0.046, -0.010)]
    profile(k, 'metalDark', F, outline, -HALF_W - 0.085, HALF_W + 0.085, bevel=0.010, name='overhead-housing')
    # Saddle up into the yoke foot.
    k.box('metalDark', (0.86, 0.070, 0.20), (0, 3.704, -8.44), bevel=0.010, name='overhead-saddle')
    # Lip round the face: the modules sit down inside it.
    for sy in (-1, 1):
        k.box('trim', (2 * HALF_W + 0.060, 0.016, 0.012), F.p(0, sy * (HALF_D + 0.014), 0.011), bevel=0.003, rot=F.R,
              name='overhead-lip')
    for sx in (-1, 1):
        k.box('trim', (0.016, 2 * HALF_D + 0.044, 0.012), F.p(sx * (HALF_W + 0.022), 0, 0.011), bevel=0.003, rot=F.R,
              name='overhead-lip')
        # End cheek with cooling slots and a hand-hold.
        x = sx * (HALF_W + 0.0855)
        for i in range(5):
            k.box('rubber', (0.003, 0.090, 0.008), F.p(x, -0.04, -0.030 - i * 0.020), bevel=0.0, rot=F.R, name='overhead-vent')
        hx = sx * (HALF_W + 0.052)
        path = [F.p(hx, -0.105, 0.004), F.p(hx, -0.105, 0.040), F.p(hx, -0.080, 0.052), F.p(hx, 0.080, 0.052),
                F.p(hx, 0.105, 0.040), F.p(hx, 0.105, 0.004)]
        k.tube('metal', smooth_path(path, 3), 0.0085, 12, 'overhead-handhold')
        for y in (-0.105, 0.105):
            k.rev('metalDark', [(0.0, 0.0), (0.016, 0.0), (0.016, 0.004), (0.011, 0.010), (0.0, 0.010)],
                  F.p(hx, y, 0.006), F.v(0, 0, 1), 14, 'handhold-boss')
        # Chart spot on the outboard corner, aimed at the pilot's lap.
        c = F.p(sx * (HALF_W + 0.050), HALF_D + 0.030, -0.020)
        aim = (F.v(0, 0.45, 1.0)).normalized()
        k.rev('metalDark', [(0.0, -0.010), (0.020, -0.010), (0.026, 0.004), (0.026, 0.030), (0.022, 0.032), (0.022, 0.012),
                            (0.0, 0.012)], c, aim, 20, 'overhead-spot')
        k.rev('lampWarm', [(0.0, 0.014), (0.021, 0.014), (0.0, 0.0165)], c, aim, 16, 'overhead-spot-lens')
    # Loom from the casting up into the spine.
    for dx in (-0.05, 0.0, 0.05):
        k.tube('rubber', [(dx, 3.70, -8.300), (dx, 3.76, -8.285), (dx * 0.6, 3.83, -8.30), (dx * 0.4, 3.90, -8.34)],
               0.008, 8, 'overhead-loom')


def module(k, F, cx, spec):
    title, legends, lamps, lower, deg = spec
    w, d = MODULE - 0.014, 2 * HALF_D - 0.010
    k.box('panelDark', (w, d, 0.004), F.p(cx, 0, 0.007), bevel=0.0012, rot=F.R, seg=1, name='overhead-module')
    P = Face(F.p(cx, 0, 0.009), F.R)
    for sx in (-1, 1):
        for sy in (-1, 1):
            hw_dzus(k, P, sx * (w / 2 - 0.011), sy * (d / 2 - 0.011))
    right, up = F.v(1), F.v(0, 1)
    k.label(title, 0.0105, P.p(0, d / 2 - 0.020, 0.0), right, up, 'decalLight')
    k.box('decalLight', (w - 0.060, 0.0008, 0.0004), P.p(0, d / 2 - 0.030, 0.0002), bevel=0, rot=F.R, name='overhead-rule')
    # Four switches under their status lamps.
    for i, (text, lamp) in enumerate(zip(legends, lamps)):
        x = (i - 1.5) * 0.058
        k.label(text, 0.0058, P.p(x, 0.090, 0.0), right, up, 'decalLight')
        if lamp:
            hw_lamp(k, P, x, 0.108, lamp)
        hw_toggle(k, P, x, 0.066, 1 if (i + int(abs(cx) * 10)) % 3 else -1)
    k.box('decalLight', (w - 0.060, 0.0008, 0.0004), P.p(0, 0.036, 0.0002), bevel=0, rot=F.R, name='overhead-rule')
    if lower == 'guard':
        for x, text in ((-0.070, 'EMER PWR'), (0.0, 'BUS ISOL'), (0.070, 'DUMP')):
            hw_guard(k, P, x, -0.030)
            k.label(text, 0.0055, P.p(x, 0.012, 0.0), right, up, 'decalLight')
        for x in (-0.035, 0.035):
            hw_pot(k, P, x, -0.105, deg + x * 900)
    elif lower == 'rotary':
        hw_rotary(k, P, -0.060, -0.050, 0.019, deg)
        k.label('MODE', 0.0055, P.p(-0.060, 0.012, 0.0), right, up, 'decalLight')
        for j, t in enumerate(('OFF', 'AUTO', 'MAN')):
            k.label(t, 0.0045, P.p(-0.060 + (j - 1) * 0.036, -0.012 - (0.012 if j != 1 else -0.004), 0.0), right, up,
                    'decalLight')
        for x in (0.040, 0.092):
            hw_guard(k, P, x, -0.040)
        k.label('ISOL', 0.0055, P.p(0.066, 0.012, 0.0), right, up, 'decalLight')
        for x in (-0.090, -0.030, 0.040, 0.092):
            hw_lamp(k, P, x, -0.118, 'btnAmber' if x > 0.05 else 'btnGreen')
    else:
        for i, text in enumerate(('PANEL', 'FLOOD', 'CHART', 'CABIN')):
            x = (i - 1.5) * 0.058
            hw_pot(k, P, x, -0.040, deg + i * 70)
            k.label(text, 0.0055, P.p(x, -0.010, 0.0), right, up, 'decalLight')
        for i in range(4):
            hw_toggle(k, P, (i - 1.5) * 0.058, -0.110, -1 if i % 2 else 1)


def build(k):
    F = Face(ORIGIN, pitch(76))
    housing(k, F)
    k.box('rubber', (2 * HALF_W + 0.020, 2 * HALF_D + 0.012, 0.004), F.p(0, 0, 0.0055), bevel=0, rot=F.R, name='overhead-tray')
    for i, spec in enumerate(MODULES):
        module(k, F, (i - 1.5) * MODULE, spec)
    # Finger rails between modules.
    for i in range(-1, 2):
        x = i * MODULE
        k.box('metalDark', (0.007, 2 * HALF_D - 0.012, 0.016), F.p(x, 0, 0.014), bevel=0.0025, rot=F.R, name='overhead-rail')
        for y in (-HALF_D + 0.020, HALF_D - 0.020):
            cap_screw(k, F.p(x, y, 0.022), F.v(0, 0, 1), 0.0030)

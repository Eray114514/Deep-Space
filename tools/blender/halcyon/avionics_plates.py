"""Legend sheet for the flight-deck panels: avionics-plates.png.

Run with desktop Python and Pillow (Windows, for Bahnschrift):
    uv run --no-project --with pillow python tools/blender/halcyon/avionics_plates.py

Everything here is drawn from avionics_layout.py, the same table the Blender
build places the switches from, so a legend can never drift off its control.
The sheet is drawn at twice its size and reduced, which is what keeps 2 mm
lettering clean at 1.8 px/mm.
"""
import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent))
import avionics_layout as A  # noqa: E402

SS = 2                                        # supersampling
PLATE, BAND, WELL = '#23262a', '#2b2f34', '#0d0e10'
INK, DIMINK, ICE, ORANGE, KEYCAP = '#eceff1', '#9da6ac', '#a6d2e2', '#e58a3c', '#3a3f45'
sheet = Image.new('RGB', (A.ATLAS * SS, A.ATLAS * SS), '#1b1d20')
draw = ImageDraw.Draw(sheet)
_fonts = {}


def font(px, style='SemiBold SemiCondensed'):
    key = (round(px * 2), style)
    if key not in _fonts:
        try:
            f = ImageFont.truetype('bahnschrift.ttf', size=max(6, round(px)))
            f.set_variation_by_name(style)
        except (OSError, ValueError):
            f = ImageFont.truetype('consolab.ttf', size=max(6, round(px)))
        _fonts[key] = f
    return _fonts[key]


class Area:
    """A rectangle of the sheet addressed in millimetres."""

    def __init__(self, x, y, scale):
        self.x, self.y, self.k = x * SS, y * SS, scale * SS

    def p(self, u, v):
        return self.x + u * self.k, self.y + v * self.k

    def rect(self, u0, v0, u1, v1, fill=None, outline=None, width=0.3, radius=0.0):
        box = (*self.p(u0, v0), *self.p(u1, v1))
        w = max(1, round(width * self.k))
        if radius:
            draw.rounded_rectangle(box, radius=radius * self.k, fill=fill, outline=outline, width=w)
        else:
            draw.rectangle(box, fill=fill, outline=outline, width=w)

    def line(self, pts, fill=INK, width=0.3):
        draw.line([self.p(u, v) for u, v in pts], fill=fill, width=max(1, round(width * self.k)), joint='curve')

    def ring(self, u, v, r, fill=None, outline=INK, width=0.3):
        draw.ellipse((*self.p(u - r, v - r), *self.p(u + r, v + r)), fill=fill, outline=outline, width=max(1, round(width * self.k)))

    def arc(self, u, v, r, a0, a1, fill=INK, width=0.3):
        """angles in degrees clockwise from 'forward' (up the sheet)"""
        draw.arc((*self.p(u - r, v - r), *self.p(u + r, v + r)), a0 - 90, a1 - 90, fill=fill, width=max(1, round(width * self.k)))

    def text(self, u, v, s, cap, fill=INK, anchor='mm', style='SemiBold SemiCondensed'):
        """cap = capital height in mm"""
        draw.text(self.p(u, v), s, font=font(cap * self.k / 0.70, style), fill=fill, anchor=anchor)

    def polar(self, u, v, r, deg):
        t = math.radians(deg)
        return u + math.sin(t) * r, v - math.cos(t) * r

    def tick(self, u, v, r0, r1, deg, fill=INK, width=0.3):
        self.line([self.polar(u, v, r0, deg), self.polar(u, v, r1, deg)], fill, width)

    def hazard(self, u0, v0, u1, v1, pitch=3.0):
        """orange and black diagonal stripes clipped to the rectangle"""
        x0, y0 = self.p(u0, v0)
        x1, y1 = self.p(u1, v1)
        tile = Image.new('RGB', (int(x1 - x0), int(y1 - y0)), WELL)
        td = ImageDraw.Draw(tile)
        step = pitch * self.k
        k = -tile.height
        while k < tile.width + tile.height:
            td.polygon([(k, tile.height), (k + step / 2, tile.height), (k + step / 2 + tile.height, 0), (k + tile.height, 0)], fill=ORANGE)
            k += step
        sheet.paste(tile, (int(x0), int(y0)))


def group(a, it):
    u0, v0, u1, v1, title = it['u0'], it['v0'], it['u1'], it['v1'], it['title']
    a.rect(u0, v0, u1, v1, outline=DIMINK, width=0.3, radius=3.0)
    tw = draw.textlength(title, font=font(3.2 * a.k / 0.70)) / a.k
    a.rect(u0 + 7, v0 - 2.6, u0 + 11 + tw, v0 + 2.6, fill=PLATE)
    a.text(u0 + 9, v0, title, 3.2, ICE, 'lm')


def control(a, it):
    k, u, v = it['k'], it.get('u'), it.get('v')
    if k == 'group':
        group(a, it)
    elif k == 'toggle':
        a.ring(u, v, 7.2, outline=DIMINK, width=0.3)
        a.text(u, v - 14.5, it['up'], 2.7, INK if it['pos'] > 0 else DIMINK)
        a.text(u, v + 13.5, it['down'], 2.7, INK if it['pos'] < 0 else DIMINK)
        a.text(u, v + 21.5, it['label'], 3.3)
    elif k == 'guard':
        a.hazard(u - 13.5, v - 24, u + 13.5, v + 22)
        a.rect(u - 11, v - 21.5, u + 11, v + 19.5, fill=PLATE)
        a.text(u, v + 28.5, it['label'], 3.3, ORANGE)
    elif k == 'korry':
        a.rect(u - 11.2, v - 11.2, u + 11.2, v + 11.2, fill=WELL, outline=DIMINK, width=0.3, radius=1.2)
        a.rect(u - 9.2, v - 9.2, u + 9.2, v + 9.2, fill='#15171a', radius=1.0)
        words = it['label'].split(' ')
        if len(it['label']) > 6 and len(words) > 1:
            a.text(u, v - 5.6, words[0], 2.5)
            a.text(u, v - 1.8, ' '.join(words[1:]), 2.5)
        else:
            a.text(u, v - 4.0, it['label'], 2.9)
        a.rect(u - 7.2, v + 1.6, u + 7.2, v + 7.4, fill=WELL, radius=0.6)
        if it['state'] and not it['lamp']:
            a.text(u, v + 4.5, it['state'], 2.0, DIMINK)
    elif k == 'rotary':
        r, stops = it['r'], it['stops']
        a.ring(u, v, r + 2.4, outline=DIMINK, width=0.3)
        span = 50.0 * (len(stops) - 1) if len(stops) < 5 else 240.0
        for i, s in enumerate(stops):
            deg = -span / 2 + span * i / (len(stops) - 1)
            a.tick(u, v, r + 2.4, r + 5.8, deg, INK, 0.5)
            if s:
                pu, pv = a.polar(u, v, r + 10.6, deg)
                a.text(pu, pv, s, 2.9, INK if i == it['at'] else DIMINK)
        if len(stops) >= 5:
            a.arc(u, v, r + 4.2, -span / 2, span / 2, DIMINK, 0.3)
        a.text(u, v + r + 17.0, it['label'], 3.3)
    elif k == 'pot':
        for i in range(13):
            deg = -135 + 270 * i / 12
            a.tick(u, v, 12.0, 12.8 + 2.6 * i / 12, deg, INK if i % 3 == 0 else DIMINK, 0.25 + 0.5 * i / 12)
        a.text(u, v + 21.5, it['label'], 3.3)
    elif k == 'breaker':
        a.ring(u, v, 7.6, outline=DIMINK, width=0.3)
        a.ring(u, v, 5.2, fill='#0a0a0b', outline='#0a0a0b')
        a.text(u, v, it['amps'], 3.0, '#f1f3f4')
        a.text(u, v - 12.0, it['label'], 2.5, ORANGE if it['out'] else INK)
    elif k == 'lamp':
        a.ring(u, v, 6.4, outline=DIMINK, width=0.3)
        a.text(u, v + 11.5, it['label'], 3.0)
    elif k == 'key':
        w, h = it['w'], it['h']
        a.rect(u - w / 2 - 1.6, v - h / 2 - 1.6, u + w / 2 + 1.6, v + h / 2 + 1.6, fill=WELL, radius=2.2)
        a.rect(u - w / 2, v - h / 2, u + w / 2, v + h / 2, fill=KEYCAP, radius=2.0)
        a.text(u, v, it['face'], 6.2 if len(it['face']) == 1 else 3.6, '#eef1f2')
    elif k == 'dzus':
        a.ring(u, v, 5.6, fill=WELL, outline=DIMINK, width=0.25)


def panel(spec):
    x, y, _, _ = A.panel_rect(spec)
    a = Area(x, y, A.PANEL_SCALE)
    w, h = spec['size']
    a.rect(0, 0, w, h, fill=PLATE)
    a.rect(0, 0, w, 27, fill=BAND)
    a.rect(0, 0, 3.2, 27, fill=ORANGE)
    a.line([(0, 27), (w, 27)], DIMINK, 0.3)
    a.text(26, 14, spec['title'], 5.4, INK, 'lm', 'Bold SemiCondensed')
    a.text(w - 26, 14, spec['code'], 2.4, DIMINK, 'rm')
    for it in spec['items']:
        control(a, it)
    extras = EXTRAS.get(spec['name'])
    if extras:
        extras(a, spec)
    # machined edge: a dark gap and a light chamfer line just inside it
    a.rect(0, 0, w, h, outline='#111315', width=0.7)
    a.rect(0.9, 0.9, w - 0.9, h - 0.9, outline='#3d4248', width=0.3)


def aft_left(a, spec):
    q = spec['quadrant']
    pu, pv = q['pivot']
    a.hazard(q['u0'] - 5, q['v0'] - 5, q['u1'], q['v1'] + 5, 4.0)
    a.rect(q['u0'], q['v0'], q['u1'], q['v1'], fill=WELL)
    for name, dv in (('MAX', -150), ('CLB', -96), ('CRZ', -42), ('IDLE', 34), ('REV', 118)):
        a.line([(q['u0'] - 16, pv + dv), (q['u0'] - 6, pv + dv)], INK, 0.5)
        a.text(q['u0'] - 18, pv + dv, name, 2.8, ORANGE if name in ('MAX', 'REV') else INK, 'rm')
    a.text(q['u0'] + 80, q['v0'] - 16, 'THRUST', 4.2, INK, 'mm', 'Bold SemiCondensed')
    a.text(q['u0'] + 80, q['v1'] + 22, 'FRICTION  <  >', 2.6, DIMINK)
    a.text(q['u0'] + 80, q['v1'] + 46, 'A/THR  DISC', 2.6)
    a.ring(q['u0'] + 80, q['v1'] + 64, 8.0, outline=DIMINK)


def aft_right(a, spec):
    g, d, b = spec['gear'], spec['dial'], spec['ball']
    a.rect(g['u'] - 9, g['v0'] - 12, g['u'] + 9, g['v1'] + 12, fill=WELL, outline=DIMINK, radius=9.0)
    a.text(g['u'] + 34, g['v0'] - 2, 'UP', 3.6, INK)
    a.text(g['u'] + 34, g['v1'] + 2, 'DN', 3.6, INK)
    a.text(g['u'] - 34, (g['v0'] + g['v1']) / 2 - 8, 'OFF', 2.4, DIMINK)
    a.line([(g['u'] - 26, (g['v0'] + g['v1']) / 2), (g['u'] - 12, (g['v0'] + g['v1']) / 2)], DIMINK, 0.4)
    a.text(g['u'] - 34, g['v1'] + 22, 'LIMIT 140 M/S', 2.0, ORANGE, 'lm')
    a.rect(226, 56, 456, 92, fill='#070809', outline=DIMINK, radius=1.5)
    n = len(d['marks'])
    for i in range((n - 1) * 4 + 1):
        deg = -130 + 260 * i / ((n - 1) * 4)
        major = i % 4 == 0
        a.tick(d['u'], d['v'], d['r'] + 6, d['r'] + (11 if major else 8.5), deg, INK if major else DIMINK, 0.5 if major else 0.3)
        if major:
            pu, pv = a.polar(d['u'], d['v'], d['r'] + 17.5, deg)
            a.text(pu, pv, d['marks'][i // 4], 3.0)
    a.arc(d['u'], d['v'], d['r'] + 6, -130, 130, DIMINK, 0.3)
    a.text(d['u'] + 96, d['v'] - 52, 'AUTO', 2.6, DIMINK)
    a.ring(b['u'], b['v'], b['r'] + 5, fill=WELL, outline=DIMINK)


EXTRAS = {'aft-l': aft_left, 'aft-r': aft_right}


def placard(name, size_mm, painter, bg=PLATE, upright=False):
    """Draw a placard at PLACARD_SCALE; `upright` strips are drawn lying down
    and stood on end, so their long axis runs up the sheet."""
    x, y, w, h = A.PLACARDS[name]
    scale = (h if upright else w) / size_mm[0]
    global sheet, draw
    saved = sheet, draw
    tile = Image.new('RGB', ((h if upright else w) * SS, (w if upright else h) * SS), bg)
    sheet, draw = tile, ImageDraw.Draw(tile)
    painter(Area(0, 0, scale), *size_mm)
    sheet, draw = saved
    if upright:
        tile = tile.transpose(Image.Transpose.ROTATE_90)
    sheet.paste(tile, (x * SS, y * SS))


def knob(name):
    def paint(a, w, h):
        cu, cv = w / 2, 23.0
        a.ring(cu, cv, 17.5, outline=DIMINK, width=0.25)
        stops = {'BARO': ['-', '', '', 'STD', '', '', '+'], 'REF': ['SPD', '', 'HDG', '', 'ALT'], 'DIM': None,
                 'RANGE': ['5', '10', '20', '40', '80', '160'], 'MAP': ['OFF', 'ARC', 'ROSE', 'PLAN'], 'SEL': ['<', '', 'PUSH', '', '>']}[name]
        if stops is None:
            for i in range(17):
                a.tick(cu, cv, 18.6, 19.4 + 3.4 * i / 16, -130 + 260 * i / 16, INK if i % 4 == 0 else DIMINK, 0.25 + 0.5 * i / 16)
        else:
            n = len(stops)
            for i, s in enumerate(stops):
                deg = -120 + 240 * i / (n - 1)
                a.tick(cu, cv, 18.6, 21.6, deg, INK, 0.45)
                if s:
                    pu, pv = a.polar(cu, cv, 26.2, deg)
                    a.text(pu, pv, s, 2.5 if len(s) > 1 else 3.2, DIMINK)
        a.text(cu, h - 5.2, name, 4.4, INK, 'mm', 'Bold SemiCondensed')
    return paint


def title_strip(a, w, h):
    a.rect(0, 0, 1.6, h, fill=ORANGE)
    a.text(w / 2, h / 2, 'ATTITUDE   /   FLIGHT DIRECTOR', 5.0, INK, 'mm', 'Bold SemiCondensed')
    a.text(8, h / 2, 'PFD-1', 3.0, ICE, 'lm')
    a.text(w - 6, h / 2, 'P/N 07-410-02   MOD C', 2.3, DIMINK, 'rm')


def softkey_strip(a, w, h):
    for i in range(8):
        cu = w * (i + 0.5) / 8
        a.text(cu, h / 2, f'L{i + 1}', 2.6, DIMINK)
        a.line([(cu - 14, h / 2), (cu - 6, h / 2)], DIMINK, 0.25)
        a.line([(cu + 6, h / 2), (cu + 14, h / 2)], DIMINK, 0.25)


def annunciator_strip(a, w, h):
    n = len(A.ANNUNCIATORS)
    for i, s in enumerate(A.ANNUNCIATORS):
        a.text(w * (i + 0.5) / n, h / 2, s, 3.4, INK)
        if i:
            a.line([(w * i / n, 3), (w * i / n, h - 3)], DIMINK, 0.25)


def caution(head, lines, stripe=True):
    def paint(a, w, h):
        a.rect(0, 0, w, h, fill='#d9dcdd')
        if stripe:
            a.hazard(0, 0, w, 9.5, 5.0)
        else:
            a.rect(0, 0, w, 9.5, fill=ORANGE)
        a.rect(w * 0.26, 1.6, w * 0.74, 7.9, fill=ORANGE)
        a.text(w / 2, 4.8, head, 3.6, '#141516', 'mm', 'Bold SemiCondensed')
        for i, s in enumerate(lines):
            a.text(w / 2, 15.0 + i * 6.4, s, 2.9, '#1c1e20')
        a.rect(0, 0, w, h, outline='#141516', width=0.5)
    return paint


def dataplate(lines, code):
    def paint(a, w, h):
        a.rect(0, 0, w, h, fill='#b9bdc0')
        a.rect(1.2, 1.2, w - 1.2, h - 1.2, outline='#2a2c2e', width=0.3)
        for i, s in enumerate(lines):
            a.text(4.5, 6.0 + i * 5.6, s, 3.0 if i == 0 else 2.2, '#17191b', 'lm', 'Bold SemiCondensed' if i == 0 else 'SemiBold SemiCondensed')
        u = w - 34.0
        for i, bit in enumerate(code):
            if bit == '1':
                a.rect(u + i * 0.62, h - 12.5, u + i * 0.62 + 0.45, h - 4.0, fill='#17191b')
    return paint


def bezel(name, role):
    def paint(a, w, h):
        a.text(8, h / 2, name, 5.0, INK, 'lm', 'Bold SemiCondensed')
        a.text(48, h / 2, role, 3.2, DIMINK, 'lm')
        a.text(w - 8, h / 2, 'HALCYON AVIONICS', 2.6, DIMINK, 'rm')
        a.ring(w - 64, h / 2, 2.0, fill=ICE, outline=ICE)
    return paint


def quadrant_scale(a, w, h):
    for i in range(41):
        major = i % 10 == 0
        a.line([(6 + (w - 12) * i / 40, 1.5), (6 + (w - 12) * i / 40, 5.5 if major else 3.6)], INK if major else DIMINK, 0.5 if major else 0.3)
    for i, s in enumerate(['REV', 'IDLE', 'CRZ', 'CLB', 'MAX']):
        a.text(6 + (w - 12) * i / 4, 10.2, s, 3.0, ORANGE if s in ('REV', 'MAX') else INK, 'mm' if 0 < i < 4 else ('lm' if i == 0 else 'rm'))


def inspect_stamp(a, w, h):
    a.rect(0, 0, w, h, fill='#dfe2df')
    a.ring(w / 2, h / 2, 16.5, outline='#2f7d57', width=1.0)
    a.ring(w / 2, h / 2, 12.2, outline='#2f7d57', width=0.4)
    a.text(w / 2, h / 2 - 3.2, 'QA 07', 4.0, '#2f7d57', 'mm', 'Bold SemiCondensed')
    a.text(w / 2, h / 2 + 3.6, '2291-11', 2.4, '#2f7d57')
    a.text(w / 2, 3.2, 'INSPECTED', 2.2, '#2f7d57')


def esd_label(a, w, h):
    a.rect(0, 0, w, h, fill='#e2b63a')
    a.rect(1.4, 1.4, w - 1.4, h - 1.4, outline='#141516', width=0.6)
    draw.polygon([a.p(w / 2, 5), a.p(w / 2 + 14, 28), a.p(w / 2 - 14, 28)], fill='#141516')
    a.text(w / 2, 20.5, '!', 9.0, '#e2b63a', 'mm', 'Bold SemiCondensed')
    a.text(w / 2, 33.5, 'STATIC SENSITIVE', 2.6, '#141516', 'mm', 'Bold SemiCondensed')
    a.text(w / 2, 40.0, 'GROUND BEFORE SERVICE', 2.0, '#141516')


for spec in A.PANELS.values():
    panel(spec)
for name in A.KNOBS:
    placard('knob-' + name.lower(), A.KNOB_PLATE, knob(name))
placard('title', (332, 16), title_strip, upright=True)
placard('softkeys', (332, 12), softkey_strip, upright=True)
placard('annunciators', (800, 18), annunciator_strip, bg=WELL)
placard('stow', (110, 36), caution('CAUTION', ['PULL LOCK PIN TO STOW', 'KEEP HANDS CLEAR OF TRUNNION'], stripe=False))
placard('pinch', (110, 36), caution('WARNING', ['PINCH POINT', 'PANEL TILTS ON SEAT TRAVEL']))
placard('rudder', (90, 36), caution('RUDDER', ['PEDAL ADJUST   < FWD    AFT >', 'LOCK BEFORE FLIGHT'], stripe=False))
placard('mfd-data', (90, 36), dataplate(['DISPLAY UNIT  MFD-12', 'P/N 31-552-07     S/N 00412', '28 VDC   4.2 A   MOD A B C', 'HALCYON AVIONICS'], '110100111010011011101001011010111001101'))
placard('rack', (120, 36), dataplate(['AVIONICS BAY 1', 'FLIGHT DIRECTOR COMPUTER  FDC-7', 'P/N 07-410-02   28 VDC   COOLING AIR REQD', 'DO NOT OBSTRUCT INTAKE'], '101101110100110101110110100101101110101'))
placard('bezel-l', (260, 18), bezel('MFD-L', 'SYSTEMS'))
placard('bezel-r', (260, 18), bezel('MFD-R', 'NAVIGATION'))
placard('quadrant', (200, 14.7), quadrant_scale)
placard('inspect', (60, 40), inspect_stamp)
placard('esd', (60, 46), esd_label)

out = Path(__file__).with_name('avionics-plates.png')
sheet = sheet.resize((A.ATLAS, A.ATLAS), Image.Resampling.LANCZOS).quantize(colors=96, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
sheet.save(out, optimize=True)
print('wrote', out, out.stat().st_size // 1024, 'kB')

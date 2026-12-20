"""Deck plan of berth D04 for the on-foot walker.

Written in the shape `src/station/port.js` documents for `Bay.walk`:
rectangles of deck that connect where they touch, and solid footprints
inside them, all in berth x/z. Footprints are grown by the walker's
half width, since the walker is tested as a point.
"""
import json

from plan import BACK, BAY_Z, FRAMES, PORTAL, WALL

BODY = 0.35                       # half width of a walker
STAIRS = (-24.0, -176.0)          # foot of the gallery stairs, see fitout.py

ZONES = [
    # flight deck between the portal and the aft wall
    dict(min=[-WALL + 1.7, BACK + 3.2], max=[WALL - 1.7, PORTAL - 1.25], surface='hangar'),
    # threshold between the jambs, up to the leaf track
    dict(min=[-49.5, PORTAL - 1.25], max=[49.5, -2.6], surface='hangar'),
    # parts store, +X bay
    dict(min=[WALL - 1.7, BAY_Z[0] + 0.5], max=[86.2, BAY_Z[1] - 0.6], surface='hangar'),
    # fuel station apron, -X bay, up to the bund kerb
    dict(min=[-71.6, BAY_Z[0] + 0.5], max=[-WALL + 1.7, BAY_Z[1] - 0.6], surface='hangar'),
]

# Where a walker starts: under the dispatch room, looking down the berth.
SPAWN = dict(x=0.0, z=-192.0, yaw=0.0, pitch=0.055)
GUIDE = -140.0


def structure():
    """Footprints of what the modelling modules do not register themselves."""
    out = []
    for z in FRAMES:
        for s in (-1, 1):
            x0, x1 = sorted((s * (WALL - 1.21), s * WALL))
            out.append(dict(name='column', box=[x0, z - 0.45, x1, z + 0.45]))
    for z in STAIRS:
        for s in (-1, 1):
            x0, x1 = sorted((s * (WALL - 3.9), s * (WALL - 2.5)))
            out.append(dict(name='gallery stair', box=[x0, z - 10.8, x1, z + 0.1]))
    out.append(dict(name='goods lift', box=[-25.4, BACK, -19.2, BACK + 4.5]))
    out.append(dict(name='stair tower', box=[18.0, BACK, 25.0, BACK + 2.9]))
    return out


def touches(box, zone):
    return box[0] < zone['max'][0] and box[2] > zone['min'][0] and box[1] < zone['max'][1] and box[3] > zone['min'][1]


def export(kit, path):
    blocks = []
    for item in list(kit.blocks) + structure():
        if 'circle' in item:
            x, z, r = item['circle']
            box = [x - r, z - r, x + r, z + r]
        else:
            box = list(item['box'])
        box = [box[0] - BODY, box[1] - BODY, box[2] + BODY, box[3] + BODY]
        if any(touches(box, zone) for zone in ZONES):
            blocks.append(dict(name=item['name'], min=[round(box[0], 2), round(box[1], 2)],
                               max=[round(box[2], 2), round(box[3], 2)]))
    blocks.sort(key=lambda b: (b['min'][1], b['min'][0]))
    plan = dict(floor=-16.0, spawn=SPAWN, guide=GUIDE, zones=ZONES, blocks=blocks)
    lines = ['{', ' "floor": %s,' % json.dumps(plan['floor']), ' "spawn": %s,' % json.dumps(SPAWN),
             ' "guide": %s,' % json.dumps(GUIDE), ' "zones": [']
    lines += ['  %s%s' % (json.dumps(z), ',' if i < len(ZONES) - 1 else '') for i, z in enumerate(ZONES)]
    lines += [' ],', ' "blocks": [']
    lines += ['  %s%s' % (json.dumps(b, ensure_ascii=False), ',' if i < len(blocks) - 1 else '')
              for i, b in enumerate(blocks)]
    lines += [' ]', '}', '']
    path.write_text('\n'.join(lines), encoding='utf-8')
    return plan

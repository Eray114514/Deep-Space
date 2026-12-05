"""Where every control on the flight-deck panels sits.

One table drives two things that have to agree to the millimetre: the printed
legend sheet (avionics_plates.py, Pillow) and the hardware that stands on it
(cockpit_avionics.py, Blender). Pure data, so both can import it.

Plate coordinates are millimetres from the plate's forward-left corner as
the pilot reads it: u to ship starboard, v aft. The sheet is drawn the same
way up.
"""

ATLAS = 2048            # px, square
PANEL_SCALE = 1.8       # px per mm on the big console plates
PLACARD_SCALE = 3.0     # px per mm on small placards


def T(u, v, label, up='ON', down='OFF', pos=1):
    """toggle switch; pos +1 forward (up on the legend), -1 aft, 0 centre"""
    return dict(k='toggle', u=u, v=v, label=label, up=up, down=down, pos=pos)


def G(u, v, label, pos=-1):
    """toggle under a hinged orange guard"""
    return dict(k='guard', u=u, v=v, label=label, pos=pos)


def K(u, v, label, state='ON', lamp='btnGreen'):
    """square push-button annunciator: legend on the cap, lit bar below it"""
    return dict(k='korry', u=u, v=v, label=label, state=state, lamp=lamp)


def R(u, v, label, stops, at=1, r=17):
    """rotary selector: stops are the legends round the skirt"""
    return dict(k='rotary', u=u, v=v, label=label, stops=stops, at=at, r=r)


def P(u, v, label):
    """small dimmer knob over a tapered wedge scale"""
    return dict(k='pot', u=u, v=v, label=label)


def B(u, v, label, amps='5', out=False):
    """circuit breaker; out = popped"""
    return dict(k='breaker', u=u, v=v, label=label, amps=amps, out=out)


def L(u, v, label, lamp='btnGreen'):
    return dict(k='lamp', u=u, v=v, label=label, lamp=lamp)


def KEY(u, v, face, w=30, h=30):
    return dict(k='key', u=u, v=v, face=face, w=w, h=h)


def BOX(u0, v0, u1, v1, title):
    """outlined group with its name set into the top rule"""
    return dict(k='group', u0=u0, v0=v0, u1=u1, v1=v1, title=title)


def dzus(w, h, mid=True):
    pts = [(11, 11), (w - 11, 11), (11, h - 11), (w - 11, h - 11)]
    if mid:
        pts += [(w / 2, 11), (w / 2, h - 11)]
    return [dict(k='dzus', u=u, v=v) for u, v in pts]


FWD_L = dict(
    name='fwd-l', title='ENV  /  ELEC', code='PNL 2L   HX-2291-31', size=(500, 370), origin=(4, 1024),
    items=[
        BOX(24, 40, 250, 216, 'ELECTRICAL POWER'),
        K(58, 84, 'BAT 1'), K(108, 84, 'BAT 2'), K(158, 84, 'GEN'), K(208, 84, 'EXT PWR', state='AVAIL', lamp=None),
        T(58, 164, 'BUS TIE', 'AUTO', 'ISOL'), T(108, 164, 'AVIONICS'), T(158, 164, 'INVERTER'), T(208, 164, 'STBY PWR', 'ARM', 'OFF', pos=-1),
        BOX(266, 40, 476, 216, 'AIR  /  ECS'),
        R(318, 98, 'PACK FLOW', ['LO', 'NORM', 'HI'], at=1), R(424, 98, 'CABIN TEMP', ['C', '', 'AUTO', '', 'H'], at=2),
        K(306, 176, 'PACK 1'), K(356, 176, 'PACK 2'), G(430, 172, 'CABIN DUMP'),
        BOX(24, 232, 476, 350, 'LIGHTING'),
        P(64, 286, 'PANEL'), P(124, 286, 'FLOOD'), P(184, 286, 'DOME'), P(244, 286, 'STORM'),
        T(318, 292, 'NAV'), T(370, 292, 'STROBE'), T(422, 292, 'LANDING', pos=-1),
    ] + dzus(500, 370))

FWD_R = dict(
    name='fwd-r', title='NAV  /  SURVEY', code='PNL 2R   HX-2291-32', size=(500, 370), origin=(908, 1024),
    items=[
        BOX(24, 40, 250, 216, 'SURVEY SENSORS'),
        K(58, 84, 'LIDAR'), K(108, 84, 'RADAR'), K(158, 84, 'SPECTRO', state='STBY', lamp='btnAmber'), K(208, 84, 'GRAV'),
        T(58, 164, 'SENSOR PWR'), T(108, 164, 'GIMBAL', 'STAB', 'CAGE'), T(158, 164, 'RECORD'), T(208, 164, 'DOWNLINK', 'XMIT', 'OFF', pos=-1),
        BOX(266, 40, 476, 216, 'SCAN  /  XPDR'),
        R(318, 98, 'SCAN MODE', ['OFF', 'MAP', 'TERR', 'DEEP'], at=1), R(424, 98, 'GAIN', ['MIN', '', '', '', 'MAX'], at=3),
        K(306, 176, 'XPDR'), K(356, 176, 'IDENT', state='', lamp=None), G(430, 172, 'BEACON'),
        BOX(24, 232, 476, 350, 'AUDIO  /  DISPLAY'),
        P(64, 286, 'BRT'), P(124, 286, 'CONTR'), P(184, 286, 'COM 1'), P(244, 286, 'COM 2'),
        T(318, 292, 'INTERCOM', 'HOT', 'PTT'), T(370, 292, 'SPEAKER', pos=-1), T(422, 292, 'CVR'),
    ] + dzus(500, 370))

BREAKERS = [['ADC', 'IRS 1', 'IRS 2', 'FMC', 'DSPL L', 'DSPL R'],
            ['PUMP A', 'PUMP B', 'VALVE', 'GEAR', 'RAMP', 'DOOR'],
            ['ECS', 'O2', 'LTG', 'COM', 'XPDR', 'SPARE']]
AMPS = [['5', '5', '5', '7', '10', '10'], ['25', '25', '5', '15', '15', '5'], ['10', '5', '7', '5', '3', '5']]

AFT_L = dict(
    name='aft-l', title='DRIVE  /  POWER', code='PNL 4L   HX-2291-41', size=(500, 560), origin=(4, 8),
    # the throttle quadrant stands on the inboard third; its lever pivot is at (450, 280)
    quadrant=dict(u0=336, v0=92, u1=500, v1=468, pivot=(450, 280)),
    items=[
        BOX(24, 40, 304, 190, 'BUS POWER'),
        G(72, 112, 'BUS A', pos=1), G(134, 112, 'BUS B', pos=1), T(206, 116, 'X-FEED', 'OPEN', 'SHUT', pos=-1), T(258, 116, 'APU', 'RUN', 'OFF', pos=-1),
        BOX(24, 206, 304, 340, 'PULSE DRIVE'),
        K(64, 262, 'IGN'), K(114, 262, 'ARM', state='ARMED', lamp='btnAmber'),
        R(226, 270, 'DRIVE MODE', ['OFF', 'IDLE', 'FLT', 'JUMP'], at=2, r=19),
        BOX(24, 356, 304, 542, 'CIRCUIT BREAKERS'),
    ] + [B(52 + c * 43, 402 + r * 46, BREAKERS[r][c], AMPS[r][c], out=(r, c) == (2, 5)) for r in range(3) for c in range(6)]
    + dzus(500, 560, mid=False) + [dict(k='dzus', u=11, v=280), dict(k='dzus', u=320, v=549), dict(k='dzus', u=320, v=11)])

AFT_R = dict(
    name='aft-r', title='FLIGHT  /  DATA', code='PNL 4R   HX-2291-42', size=(500, 560), origin=(908, 8),
    gear=dict(u=100, v0=112, v1=236),          # lever slot: forward UP, aft DOWN
    dial=dict(u=342, v=372, r=40, marks=['1', '2', '5', '10', '20', '50', '100', '200', '500']),
    ball=dict(u=250, v=506, r=23),
    items=[
        BOX(24, 40, 190, 300, 'LANDING GEAR'),
        L(64, 272, 'L'), L(100, 272, 'N'), L(136, 272, 'R'),
        BOX(24, 316, 190, 450, 'RAMP  /  DOOR'),
        G(70, 388, 'RAMP'), K(140, 392, 'SEAL'),
        BOX(206, 40, 476, 260, 'DATA ENTRY'),
        BOX(206, 276, 476, 450, 'SURVEY RANGE  KM'),
        BOX(24, 466, 476, 546, 'CURSOR'),
        KEY(168, 506, 'SEL', 44, 26), KEY(332, 506, 'MENU', 44, 26),
    ] + [KEY(246 + c * 38, 118 + r * 38, face) for r, row in enumerate(['123A', '456B', '789C', '.0-D']) for c, face in enumerate(row)]
    + [KEY(424, 137, 'CLR', 34, 68), KEY(424, 213, 'ENT', 34, 68)]
    + dzus(500, 560))

PANELS = {p['name']: p for p in (FWD_L, FWD_R, AFT_L, AFT_R)}

# ---- small placards: name -> (x, y, w_px, h_px) on the sheet, drawn at PLACARD_SCALE
KNOBS = ['BARO', 'REF', 'DIM', 'RANGE', 'MAP', 'SEL']
KNOB_PLATE = (76, 56)                      # mm
PLACARDS = {}
for _i, _name in enumerate(KNOBS):
    PLACARDS['knob-' + _name.lower()] = (1816, 8 + _i * 172, 228, 168)
# long strips stand on end in the right-hand column (read with u and v swapped)
PLACARDS['title'] = (1816, 1044, 48, 996)          # 332 x 16 mm
PLACARDS['softkeys'] = (1868, 1044, 36, 996)       # 332 x 12 mm, reused for both side displays
PLACARDS['annunciators'] = (8, 1774, 1600, 36)     # 800 x 18 mm at 2 px/mm
PLACARDS['stow'] = (8, 1818, 330, 108)             # 110 x 36 mm
PLACARDS['pinch'] = (346, 1818, 330, 108)
PLACARDS['rudder'] = (684, 1818, 270, 108)         # 90 x 36 mm
PLACARDS['mfd-data'] = (962, 1818, 270, 108)
PLACARDS['rack'] = (1240, 1818, 360, 108)          # 120 x 36 mm
PLACARDS['bezel-l'] = (8, 1934, 780, 54)           # 260 x 18 mm display unit name strip
PLACARDS['bezel-r'] = (796, 1934, 780, 54)
PLACARDS['quadrant'] = (8, 1996, 600, 44)          # 200 x 14.7 mm detent scale, set along the cheek
PLACARDS['inspect'] = (1616, 1774, 180, 120)       # 60 x 40 mm inspection stamp
PLACARDS['esd'] = (1616, 1902, 180, 138)           # 60 x 46 mm static-sensitive label

ANNUNCIATORS = ['MASTER', 'FIRE', 'CELL', 'HYD', 'ELEC', 'ECS', 'NAV', 'COMM', 'DOOR', 'GEAR', 'A / P', 'CAUT']


def panel_rect(panel):
    """pixel rectangle of a console plate on the sheet"""
    x, y = panel['origin']
    w, h = panel['size']
    return x, y, round(w * PANEL_SCALE), round(h * PANEL_SCALE)


def panel_uv(panel, u, v):
    """sheet UV (Blender convention, v up) of a point on a console plate"""
    x, y, _, _ = panel_rect(panel)
    return (x + u * PANEL_SCALE) / ATLAS, 1.0 - (y + v * PANEL_SCALE) / ATLAS


def placard_uv(name):
    """(u0, v0, u1, v1) of a placard, Blender convention: v1 is its top edge"""
    x, y, w, h = PLACARDS[name]
    return x / ATLAS, 1.0 - (y + h) / ATLAS, (x + w) / ATLAS, 1.0 - y / ATLAS

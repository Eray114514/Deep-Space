"""Review cameras on the flight deck, berth space with the floor at 0:
name -> (part, eye, aim, lens in mm)."""
VIEWS = {
    'walk': ('all', (0, 1.66, -172), (0, 14, 0), 20),
    'left': ('all', (-14, 1.66, -140), (60, 14, -80), 20),
    'right': ('all', (14, 1.66, -140), (-60, 14, -80), 20),
    'aft': ('all', (0, 1.66, -55), (0, 16, -185), 20),
    'roof': ('all', (0, 1.66, -130), (0, 58, -60), 18),
    'high': ('all', (44, 40, -24), (-24, 6, -130), 20),
    'corner': ('all', (-20, 1.66, -168), (40, 20, -60), 18),
    'door': ('all', (0, 1.66, -100), (0, 22, 0), 22),
    'doorclose': ('all', (12, 1.66, -30), (2, 14, 0), 20),
    'gallery': ('all', (40, 1.66, -94), (62, 8, -84), 24),
    'bay': ('all', (48, 1.66, -100), (62, 4, -94), 22),
    'pad': ('all', (-26, 1.66, -128), (0, 0, -100), 24),
    'gateback': ('all', (0, 1.66, -150), (0, 8, -180), 22),
    'control': ('all', (-10, 1.66, -140), (34, 16, -178), 28),
}


def berth(eye, aim):
    f = lambda p: (p[0], p[1] - 22, p[2])
    return f(eye), f(aim)


try:
    import bayviews
    VIEWS.update(bayviews.VIEWS)
except ImportError:
    pass

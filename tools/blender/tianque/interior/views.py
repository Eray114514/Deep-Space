"""Review cameras in the gate frame: name -> (part, eye, aim, lens in mm)."""
VIEWS = {
    # the way the player sees it
    'spawn': ('context', (0, 1.66, 21), (0, 2.6, 0), 21),
    'near': ('context', (0, 1.66, 10), (0, 2.9, 0), 20),
    'right': ('context', (1.2, 1.66, 9), (8.6, 2.6, 2), 21),
    'left': ('context', (-1.2, 1.66, 9), (-8.6, 2.6, 2), 21),
    'through': ('passage', (0, 1.66, 5.2), (0, 2.5, -8), 20),
    'lining': ('passage', (-1.6, 1.66, 1.2), (4.6, 1.9, -2.6), 21),
    'back': ('passage', (0, 1.66, -13), (0, 3.2, 0), 21),
    'header': ('gate', (0, 1.66, 7), (0, 7.2, 3), 24),
    # the lock column
    'lock': ('lock', (2.6, 1.66, 7.4), (5.7, 2.7, 3), 26),
    'lock-eye': ('lock', (4.3, 1.66, 5.1), (5.7, 1.45, 3.2), 32),
    'lock-jamb': ('lock', (1.0, 1.66, 2.6), (4.7, 1.9, 2.1), 26),
    'lock-close': ('lock', (3.4, 1.5, 2.9), (4.7, 1.35, 2.1), 40),
    'lock-high': ('lock', (2.2, 1.66, 5.0), (5.4, 5.0, 2.6), 26),
    # the dispatch desk
    'desk': ('dispatch', (5.6, 1.66, 7.4), (11.6, 1.3, 1.6), 24),
    'desk-front': ('dispatch', (9.6, 1.66, 4.35), (10.6, 1.15, 1.8), 21),
    'desk-screen': ('dispatch', (9.2, 1.6, 4.3), (9.3, 1.5, 2.6), 34),
    'desk-top': ('dispatch', (10.0, 1.66, 4.2), (10.9, .95, 3.1), 30),
    'desk-along': ('dispatch', (7.9, 1.55, 4.25), (14.5, 1.1, 2.4), 28),
    'lift': ('lift', (-4.6, 1.66, 9.5), (-11.4, 1.5, 1.0), 24),
    'lift-door': ('lift', (-9.6, 1.66, 4.6), (-10.4, 1.3, .5), 24),
}
VIEWS.update({
    'rear': ('context', (0, 1.66, 8), (0, 3.2, 36), 21),
    'rearleft': ('context', (2, 1.66, 26), (-11, 2.4, 36), 22),
})
VIEWS.update({
    'racks': ('context', (0, 1.66, 16), (14, 2.6, 10), 21),
    'load': ('context', (5.6, 1.66, 11), (9.5, 1.0, 8.5), 28),
    'up': ('context', (0, 1.66, 12), (3, 10, 20), 20),
})

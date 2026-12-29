"""What each piece is made of: name, linear colour, roughness, metalness."""
MATERIALS = [
    ('pearl', (.60, .595, .555), .34, 0),       # ceramic shell, the ship's limestone and pearl
    ('petrol', (.020, .044, .052), .36, 0),     # enamelled second shell
    ('graphite', (.040, .045, .050), .52, 0),   # moulded structure
    ('rubber', (.014, .016, .018), .72, 0),     # seals, bellows, soles
    ('titanium', (.30, .315, .32), .33, 1),     # rings, bolts, buckles
    ('visor', (.26, .17, .10), .05, 1),         # coated, never seen through
    ('orange', (.72, .17, .030), .45, 0),       # only what a rescuer pulls
    ('lamp', (.80, .92, 1.0), .3, 0),
    ('weave', (.058, .066, .076), .82, 0),      # the pressure layer
    ('canvas', (.150, .150, .138), .86, 0),     # outer cloth
    ('leather', (.034, .037, .040), .60, 0),    # gloves, boots, pads
    ('webbing', (.040, .046, .050), .80, 0),    # straps
    ('screen', (.02, .05, .055), .12, 0),
    ('sand', (.33, .325, .295), .40, 0),        # shell in the darker of the two creams
    ('lens', (.010, .012, .018), .05, 0),       # coated glass of the projector
    ('pane', (.010, .018, .020), .10, 0),       # its small screen
    ('signal', (.80, .92, 1.0), .3, 0),         # and its lamp
    ('anodised', (.030, .033, .037), .42, 0),   # its case, blasted and dyed
    ('machined', (.40, .405, .40), .32, 1),     # its head, and what holds it
    ('nozzle', (.20, .180, .160), .38, 1),      # the inside of a jet, blued by its own heat
]
INDEX = {m[0]: i for i, m in enumerate(MATERIALS)}

"""Finishes and colours of the living ring. Finish ids are a byte of every vertex and
are read back by src/station/habitat/finish-wgsl.js: keep the two tables in step.
Colours are linear albedo.
"""

NAMES = ('panel', 'dark', 'alloy', 'steel', 'seal', 'wood', 'linen', 'wool', 'canvas', 'leather', 'carpet', 'floor', 'paper', 'print', 'gloss',
         'screen', 'lamp', 'signal', 'glass', 'void', 'leaf', 'ceramic', 'stone', 'sand', 'hull', 'photo', 'plastic', 'brass', 'felt', 'coat',
         'lagging', 'iron', 'zinc')
ID = {name: i for i, name in enumerate(NAMES)}
UNLIT = {'lamp', 'signal', 'screen', 'glass', 'void'}
LAMP_GAIN = 10.0

# roughness and metalness for the probes
GLOSS = {'panel': (.46, 0), 'dark': (.45, 0), 'alloy': (.32, 1), 'steel': (.18, 1), 'seal': (.75, 0), 'wood': (.42, 0), 'floor': (.34, 0), 'gloss': (.06, 0),
        'ceramic': (.2, 0), 'plastic': (.5, 0), 'brass': (.3, 1), 'hull': (.5, .2), 'leather': (.45, 0), 'coat': (.40, .35),
        'lagging': (.58, 0), 'iron': (.50, .2), 'zinc': (.40, 1)}
ROUGH = (.85, 0)

# the cabin: warm
CHALK = (.450, .415, .365)         # upper walls and ceiling
SHELL = (.285, .258, .222)         # lower walls, cupboard fronts
TAUPE = (.170, .150, .130)         # recesses, plinths
WALNUT = (.185, .092, .043)
OAK = (.235, .138, .072)
UMBER = (.055, .044, .036)         # dark structure in the cabin
SHEET = (.520, .500, .465)
QUILT = (.100, .130, .152)         # grey blue, with a pale thread in it
QUILT_LINE = (.330, .325, .295)
QUILT_IN = (.360, .342, .308)
THROW = (.290, .105, .040)         # rust
FELT = (.170, .150, .127)
RUG_A, RUG_B = (.150, .118, .088), (.045, .055, .066)
HIDE = (.115, .062, .034)
JACKET = (.078, .092, .078)
BAG = (.205, .165, .105)
# the hall: cool
FROST = (.360, .368, .372)
ASH = (.190, .198, .204)
SLATE = (.105, .112, .119)
GRAPHITE = (.040, .043, .047)
INK = (.013, .014, .016)
FLOOR = (.088, .092, .096)
FLOOR_DARK = (.050, .053, .057)
# metal and small things
ALLOY, STEEL, GUN, BRASS = (.480, .485, .490), (.620, .622, .625), (.150, .155, .162), (.560, .380, .190)
RUBBER = (.018, .018, .019)
WHITE, GREY = (.680, .680, .670), (.300, .305, .310)
CREAM = (.640, .590, .490)
OCHRE = (.560, .235, .035)
SAGE = (.150, .205, .150)
LEAF, LEAF_YOUNG = (.026, .068, .020), (.060, .115, .026)
SOIL = (.040, .026, .018)
# lamps
DAY, WARM, EMBER, COOL, ICE = (1, .93, .84), (1, .74, .47), (1, .60, .30), (.80, .90, 1), (.33, .74, 1)
GREEN, AMBER, RED = (.16, .90, .42), (1, .47, .07), (1, .06, .03)

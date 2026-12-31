"""Finishes and colours of the Tianque interior.

Finish ids are written to the packed vertex colour alpha and read back by
src/station/tianque-hall.js. Keep the two tables in step.

The palette is HALCYON's (src/halcyon/ship/surfaces.js): neutral composite,
graphite structure, one ice blue light colour and very little ochre. All
values are linear albedo.
"""

FINISH = {
    'shell': 0,      # satin composite wall and door panels
    'graphite': 1,   # coated structure: frames, plinths, backing
    'alloy': 2,      # brushed alloy trim
    'steel': 3,      # machined bright steel: bolts, shafts, wear faces
    'seal': 4,       # rubber: gaskets, hoses, grips
    'deck': 5,       # floor coating
    'print': 6,      # lettering and markings laid over another surface
    'gloss': 7,      # black glass: display bezels, sensor windows, touch faces
    'screen': 8,     # live display, colour holds the place in the screen atlas
    'lamp': 9,       # luminaires, radiance = colour * LAMP_GAIN
    'tread': 10,     # chequer plate
    'soft': 11,      # upholstery and padding
    'grille': 12,    # louvres and perforated plate
    'glass': 13,     # clear glazing, drawn in the transparent pass
    'void': 14,      # unlit backing inside deep pockets
    'signal': 15,    # small status lights
}
LAMP_GAIN = 16.0

# roughness, metallic for the Cycles review renders and the probe
SURFACE = {
    'shell': (.46, 0), 'graphite': (.5, 0), 'alloy': (.33, 1), 'steel': (.2, 1),
    'seal': (.78, 0), 'deck': (.4, 0), 'print': (.5, 0), 'gloss': (.07, 0),
    'tread': (.36, .85), 'soft': (.7, 0), 'grille': (.5, .4), 'void': (1, 0),
}

# composite panels, light to dark
PALE = (.400, .408, .412)      # large wall fields
PANEL = (.265, .273, .280)     # secondary fields, doors
SLATE = (.120, .126, .133)     # recessed fields
GRAPHITE = (.044, .047, .052)  # structure
INK = (.014, .015, .017)       # backing, reveals, black glass
IRON = (.066, .070, .076)      # large structure: its form still reads against the dark
IRON_PALE = (.105, .111, .118) # plates and castings on it
# metal
ALLOY = (.480, .490, .500)
STEEL = (.610, .615, .620)
DARK_ALLOY = (.155, .162, .172)
BRONZE = (.330, .235, .150)
# floor
DECK = (.060, .063, .068)
DECK_PALE = (.115, .120, .126)
# rubber and textiles
RUBBER = (.018, .018, .020)
CLOTH = (.060, .064, .070)
# accents. Ochre marks what a hand may grab in an emergency, nothing else.
OCHRE = (.560, .235, .035)
# freight comes from elsewhere, and brings the only paint in the room
TEAL = (.046, .082, .096)
SAND = (.285, .245, .185)
RUST = (.180, .080, .040)
WHITE = (.680, .690, .690)     # print
GREY = (.300, .308, .315)      # quiet print
RED = (.420, .035, .022)
# emission colours
DAY = (1.0, .965, .915)        # main light, about 5200 K
COOL = (.780, .900, 1.0)
ICE = (.330, .740, 1.0)        # guidance
RIM = (.440, .800, 1.0)        # the line of light round the gate
WARM = (1.0, .720, .420)
SHELF = (1.0, .835, .640)      # the slots over the freight
GREEN = (.160, .900, .420)
AMBER = (1.0, .470, .070)

"""Pressure lock armour shared by the two D04 pipelines.

One quadrant in metres, measured from the meeting line. Depth is a fraction
of the available clearance on that face. All profiles are convex and CCW.
"""


def armour(plate):
    def rect(x, y, w, h, height, finish):
        plate([(x, y), (x+w, y), (x+w, y+h), (x, y+h)], height, finish)

    # The long ribs take the pressure load into the three pairs of lock dogs.
    plate([(.08, 2.45), (9, 2.45), (16.15, 13.95), (15.25, 15.62), (.08, 15.62)], .6, 'dark')
    plate([(9.55, 2.45), (12.1, 2.45), (20.36, 15.62), (17.75, 15.62)], .84, 'pale')
    plate([(12.85, 2.45), (26.85, 2.45), (26.85, 15.62), (21.13, 15.62)], .46, 'hull')
    plate([(27.17, 2.45), (32.65, 2.45), (32.65, 15.62), (27.17, 15.62)], .65, 'dark')
    plate([(33, 2.45), (36.1, 2.45), (44.2, 15.62), (33, 15.62)], .52, 'hull')
    plate([(36.7, 2.45), (39.65, 2.45), (47.75, 15.62), (44.8, 15.62)], .86, 'pale')
    plate([(40.4, 2.45), (50.7, 2.45), (50.7, 15.62), (48.5, 15.62)], .48, 'hull')
    for x in (10.08, 37.39):
        plate([(x, 2.86), (x+.86, 2.86), (x+8.29, 14.8), (x+7.43, 14.8)], .91, 'oxide')
        plate([(x+.15, 3.18), (x+.47, 3.18), (x+3.99, 8.86), (x+3.67, 8.86)], .95, 'ice')
    rect(28.1, 5, 3.6, 9.9, .74, 'gap')
    for i in range(10):
        rect(28.34, 5.3 + i * .93, 3.12, .48, .8, 'rail')
    for x in (22, 33.65, 45):
        rect(x, 3.24, 1.65, 1.94, .59, 'dark')
        rect(x + .24, 3.52, 1.17, 1.35, .63, 'rail')
        rect(x + .4, 4.3, .82, .2, .7, 'orange')
    rect(0, .15, 51, 2, .69, 'dark')
    for x, w in ((3.2, 6), (12.3, 5.5), (21, 6), (32.8, 4), (42.6, 6.7)):
        rect(x, .65, w, .46, .74, 'amber')
    for x in (0, 29.9, 49):
        a = max(x - 2.6, 0)
        b = min(x + 2.6, 51)
        plate([(a, .04), (b, .04), (b, 2.6), (b-.98, 3.58), (a+.98, 3.58), (a, 2.6)], .96, 'rail')
        rect(a+.32, .42, b-a-.64, 1.7, .99, 'gap')
        rect(a+.57, .76, b-a-1.14, .82, 1, 'hazard')

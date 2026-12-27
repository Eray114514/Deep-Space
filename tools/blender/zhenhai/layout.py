"""Assemblies of the yard and the cameras it is judged from.

Station frame, metres. +Z is nadir: the launch rail points at the sea. +Y is
up for a pilot in berth D04, +X to starboard. The crown carries the city, the
command tower and three wings on its zenith side. Three building arms close
round the rail like a claw, a capital hull in the cradle of each.
"""
import arms
import berth
import crown
import harbour
import hulls
import rail
import tower

GX, GY, GZ = 210., -5700., 1910.
LOCAL = ('Gate', 'DoorUpper', 'DoorLower')     # drawn about the portal, at (GX, GY, GZ)
CAMERAS = {
    # eye, aim, lens, direction towards the sun
    'hero': ((62000, 36000, -30000), (0, 0, 24000), 32, (-.2, .75, -.6)),
    'orbit': ((-70000, 26000, 66000), (0, 0, 24000), 34, (-.6, .6, .3)),
    'side': ((130000, 6000, 24000), (0, 0, 24000), 42, (.5, .5, -.6)),
    'below': ((24000, -16000, 118000), (0, 0, 24000), 34, (-.5, .3, .8)),
    'claw': ((26000, -22000, 20000), (0, 2000, 30000), 28, (.5, -.5, .2)),
    'crown': ((-32000, 20000, -26000), (0, 0, -3500), 40, (-.5, .6, -.6)),
    'city': ((9000, -17000, -13500), (0, -3000, -6000), 32, (.4, -.7, -.6)),
    'arm': ((30000, 14000, 20000), (12000, 4000, 27000), 34, (.8, .5, -.2)),
    'elbow': ((9000, 26000, 3000), (0, 14500, 9500), 34, (.6, .6, -.4)),
    'hull': ((-2500, 2600, 14500), (-8600, -4900, 24500), 28, (-.1, .9, -.1)),
    'ship': ((9500, 2500, 37000), (0, 9800, 27000), 32, (.6, -.4, .6)),
    'rail': ((5200, -7800, 4300), (0, 0, 14500), 30, (.4, -.8, .3)),
    'tie': ((9000, -16000, 35000), (0, -5000, 45000), 34, (.3, -.6, -.4)),
    'gate': ((GX - 60, GY + 40, GZ + 1500), (GX, GY + 60, GZ), 26, (.4, .6, .7)),
    'near': ((GX + 40, GY + 12, GZ + 520), (GX, GY + 40, GZ), 22, (.4, .6, .7)),
    'shelf': ((GX + 30, GY + 34, GZ + 330), (GX, GY + 14, GZ), 24, (.4, .6, .7)),
    'stand': ((GX - 70, GY - 6, GZ + 190), (GX - 160, GY - 12, GZ + 118), 26, (.4, .6, .7)),
    'hood': ((GX + 20, GY - 8, GZ + 130), (GX + 95, GY + 28, GZ + 20), 22, (.4, .6, .7)),
    'keep': ((GX - 3400, GY + 1500, GZ + 4600), (GX - 200, GY + 100, GZ), 34, (.5, .6, .6)),
    'back': ((GX - 900, GY - 1800, GZ + 7200), (GX, GY + 700, GZ), 32, (.4, -.3, .8)),
    'roof': ((2600, -15500, 9000), (0, -4000, 0), 26, (.4, -.3, .8)),
}


def assemblies(only=None):
    parts = {'Crown': crown.crown, 'Pylons': crown.quays, 'Sail': tower.tower, 'Vanes': tower.wings, 'Rail': rail.rail, 'Ties': arms.ties,
             'Arm0': lambda: arms.arm(0), 'Arm1': lambda: arms.arm(1), 'Arm2': lambda: arms.arm(2),
             'Cradles': lambda: arms.cradles(hulls.HULLS, hulls.form)}
    for i in range(3): parts['Keep%d' % i] = lambda i=i: harbour.harbours((GX, GY, GZ), i)
    for spec in hulls.HULLS: parts[spec['name']] = lambda spec=spec: hulls.hull(spec)
    parts.update(Gate=berth.gate, DoorUpper=lambda: berth.door(True), DoorLower=lambda: berth.door(False))
    for name, make in parts.items():
        if not only or name in only: yield name, make

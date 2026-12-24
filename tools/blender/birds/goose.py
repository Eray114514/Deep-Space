"""Anser indicus in cruising attitude. No templates or downloaded meshes."""
from math import sin, cos, tau, sqrt
from random import Random
import numpy as np
from plumage import V, X, Y, Z, ball, union, WHITE, INK

ASH = V((150, 145, 137))
PEARL = V((179, 179, 177))
FOOT = V((199, 110, 30))
EYE = V((.0312, .063, .362))


def muscles(x, y, z):
    # Flatten the back, carry the bulk ahead of the feet, draw in at the vent.
    ax = np.abs(x)
    keel = ball(x, y+.005-.098*z, z-.012, .076, .071, .175)
    belly = ball(x, y+.009+.09*(z+.065), z+.065, .073, .063, .146)
    tail = ball(x, y-.011+.07*(z+.18), z+.154, .062, .047, .104)
    pec = ball(ax-.036, y-.009-.048*z, z-.044, .047, .058, .119)
    body = union(union(keel, pec, .028), union(belly, tail, .018), .035)
    leg = ball(ax-.041, y+.036-.04*z, z+.109, .031, .029, .081)
    body = union(body, leg, .015)
    # Sinuous cervical tract carried almost horizontally, distinct gullet.
    neck_y = .038+.045*(z-.15)-.003*np.cos(29*(z-.22))
    neck_r = .024+.011*np.clip((.258-z)*7.9, 0, 1)**1.85
    neck = np.sqrt(x*x+(.90*(y-neck_y))**2+(z-np.clip(z,.125,.344))**2)-neck_r
    dewlap = ball(x, y-.035, z-.334, .025, .017, .045)
    body = union(body, neck, .042)
    skull = ball(x, y-.061+.035*(z-.35), z-.353, .032, .029, .049)
    cheek = ball(ax-.013, y-.048, z-.359, .019, .025, .039)
    brow = ball(ax-.018, y-.070+.28*(z-.351), z-.363, .0125, .012, .026)
    face = union(union(skull, cheek, .009), brow, .004)
    head = union(face, dewlap, .008)
    socket = ball(ax-.0335, y-EYE.y, z-EYE.z, .0057, .0083, .0094)
    head = -union(-head, socket, .002)
    return union(body, head, .012)


def down(p, n):
    if p.z > .30:
        return WHITE
    if p.z < -.176 or (p.z < -.116 and p.y < -.041):
        return WHITE
    if p.y > .012 and p.z < .1:
        return ASH * (.92+.08*n.y)
    gray = PEARL.lerp(ASH, min(1, max(0, .66+n.y*.6)))
    return gray * (1-.15*max(0, (p.z+.04)*5))


def grow(s, p, n, col):
    x, y, z = p
    if z > .29 and (z > .386 or (abs(z-EYE.z)<.011 and abs(y-EYE.y)<.009)):
        return
    flow = -Z + X*(x*1.7)
    if z > .31:
        s.contour(p, n, flow-Y*.26, .006, .004, .00052, col)
    elif z > .135:
        s.contour(p, n, flow, .014, .007, .00075, col)
    else:
        flank = abs(n.x) > .54 and z < .022 and y < .025
        if flank:
            flow += Y*.73
        s.contour(p, n, flow, .036 if flank else .024, .012, .00165, col)


def head(s):
    # Two webbed mandibular shells, open seam, hooked keratin nail.
    for sign in (-1, 1):
        def sample(u, v):
            angle = (u-.5)*tau*.5
            w = (.0172-.015*v+.0078*v*v)*sqrt(max(.001, 1-max(0, 6*v-5)**2))
            x = w*sin(angle)
            z = .376+.069*v
            gap = .040+.0026*sin(v*4)+.003*max(0, 5*v-4)**2
            h = (.032*(1-v)**3+.0095+.0024*sin(v*3)) if sign > 0 else .009*(1-v*.67)
            h *= sqrt(max(.003, 1-max(0, 12*v-11)**2))
            y = gap + sign*(h*cos(angle)+.00066)
            if sign > 0:
                z += .001*v**3
                y -= .003*v**7
            c = V((225, 146, 41)) if sign > 0 else V((195, 106, 29))
            n = V((sin(angle), cos(angle)*sign, .38*(1-v)**3+v**10)).normalized()
            s.vertex(V((x, y, z)), n, c, 4, u, v)
        s.patch((4, 8, 18)[s.lod], (5, 10, 23)[s.lod], sample)
    if not s.lod:
        return
    s.sphere((0, .041, .407), (.012, .0016, .034), INK, 5)
    for side in (-1, 1):
        for r, col in ((1.24, V((166, 87, 22))), (1, INK)):
            s.sphere((side*(.0118+.0004/r), .052, .412), (.001, .00155*r, .0047*r), col, 5)
        e = V((EYE.x*side, EYE.y, EYE.z))
        s.sphere(e, (.0037, .00545, .00585), V((52, 33, 22)), 6, 20, 12)
        s.sphere(e+side*.002*X, (.00185, .0034, .00345), V((10, 10, 9)), 6)
        for lid in (-1, 1):
            def curve(v):
                return e+V((side*(.0011-.0006*v), lid*((.00405 if lid > 0 else .00455)*sqrt(max(0, 4*v*(1-v))))+.0006-.001*v, (v-.5)*.012))
            s.tube(curve, lambda v: .0009, INK, 5, 13)
            s.tube(lambda v: curve(v)+Y*(lid*.00141), lambda v: .00126, V((157, 145, 130)), 5, 13)
        s.tube(lambda v: V((side*(.015-.006*v), .04+.0022*sin(v*4), .38+.061*v)),
               lambda v: .00055, INK, 5, 18)


def tail_and_feet(s):
    for i in range(-8, 9):
        a = i/8
        s.vane(V((a*.034, .017, -.151)), V((a*.073, .021-.006*a*a, -.311+.028*a*a)),
               V((.004*a, .008, -.002)), .023, .0011, V((118, 112, 107)), 8, i+8,
               tilt=.05*a, asym=.5, taper=.11, cuts=[(1, 2), (2, 3), (4, 9)][s.lod])
        if s.lod:
            for j in (1, -1):
                s.vane(V((a*.045, .014+j*.029, -.156)), V((a*.067, .020+j*.002, -.279+.016*a*a)),
                       V((0, .001*j, 0)), .028, .001, WHITE, 3, 32+i, normal=Y*j,
                       cuts=(4, 6) if s.lod == 2 else (1, 2))
    if not s.lod:
        return
    for side in (-1, 1):
        ankle = V((side*.046, -.037, -.171))
        heel = V((side*.043, -.031, -.218))
        s.tube(lambda t: ankle.lerp(heel, t), lambda t: .0065-.001*t, FOOT, 7, 7)
        s.sphere(heel, (.008, .0053, .012), FOOT, 7)
        for i in (-1, 0, 1):
            tip = V((side*.034+i*.015, -.019+i*.009, -.301+.009*abs(i)))
            s.tube(lambda t: heel.lerp(tip, t)-Y*(.005*sin(t*tau*.5)), lambda t: .0038-.0015*t, FOOT, 7, 7)
            s.sphere(tip, (.0023, .0017, .0043), INK, 7, 6, 4)
            if i:
                def web(u, v):
                    pos = heel.lerp(tip, v)
                    pos.x -= i*.015*u*v
                    pos.y -= i*.009*u*v+.005*sin(v*tau*.5)
                    s.vertex(pos, -Y, FOOT, 7, u, v)
                s.patch(2, 3, web)

def wing(s, side):
    rng = Random(546+side)
    def lead(x):
        return .113 + .015*sin(10*x-2.73)-.64*max(0, x-.475)**1.47
    def height(x):
        return .036 + .009*sin(x*9-.52)+.004*max(0, 1-x*7)
    def point(x, dz, h=0):
        return V((x*side, height(x)+h, lead(x)+dz))
    def camber(x, f):
        return (.019-.017*x)*sqrt(max(0, 4*f*(1-f)))
    # Patagium and forearm. The leading edge has thickness even in profile.
    for sign in (-1, 1):
        def sample(u, v):
            x = .044+.555*u
            f = .5-.5*cos(v*tau*.5)
            chord = .142-.054*u-.06*u**6
            h = sign*camber(x, f)+.004*(1-f)
            n = V((0, sign*sin(v*tau*.5), .55*cos(v*tau*.5))).normalized()
            s.vertex(point(x, -chord*f, h), n, ASH*(1.09 if sign > 0 else .83), 9, f, u)
        s.patch((7, 17, 39)[s.lod], (3, 5, 11)[s.lod], sample)
    # From the elbow out along the ulna, with the innermost tertials draped
    # across the outer rump. Each vane has its own cant, length and curvature.
    for i in range(20):
        t = i/19
        x = .079+.311*t
        z = -.196+.073*t-.013*sin(t*4.4)+rng.uniform(-.003, .003)
        root = point(x, -.035)
        tip = V((side*(x-.016+.089*t**1.8), height(x)-.024-.006*t, z))
        shade = 59+79*(1-t)**4 + rng.uniform(-6, 6)
        s.vane(root, tip, V((side*(.003-.009*t), .014, 0)), .039+.014*t, .0010,
               V((shade, shade-2, shade+1)), 10, i, tilt=side*.030, asym=.5+.09*side,
               taper=.040, split=.75 if i % 4 == 2 else 0, cuts=[(1, 2), (2, 4), (6, 12)][s.lod])
    # Spread outer fingers. Offset on each feather drives its own flexion.
    for i in range(10):
        t = i/9
        x = .403+.154*t
        root = point(x, -.046+.028*t)
        tx = .482+.304*sin(t*1.49)
        tz = -.122+.206*t**2.12
        if i == 9:
            tx -= .027
        tip = V((tx*side, height(x)-.024+.024*t*t, tz))
        w = .069-.041*t
        s.vane(root, tip, V((side*(-.008+.015*t), .012-.016*t, .008+.006*t)), w, .0024,
               V((46, 43, 45))*rng.uniform(.91, 1.07), 11, i, tilt=.024*side, asym=.5+.15*side,
               taper=.16, split=.833 if i in (0, 4, 7) else 0, cuts=[(2, 3), (2, 6), (8, 18)][s.lod])
    # Greater, median and lesser coverts. The line of their tips curves away
    # from the leading edge and changes direction at the base of the hand.
    for sign in (1, -1):
        for row, count in enumerate([27, 35, 44] if s.lod == 2 else [23, 24] if s.lod else [13]):
            for i in range(count):
                t = (i+.2*row)/(count-1)
                x = .066 + .475*t
                hand = max(0, (x-.324)/.217)
                f = .21-.08*row
                tip_x = x+(.002+.102*hand**1.65)*(1-.24*row)
                length = ((.222-.056*row))*(1-.22*t-.52*t**9)+rng.uniform(-.006, .006)
                a = point(x, -.142*f, sign*(camber(x, f)-.002)+.002)
                h = .008+.005*row-.002*hand
                b = point(x, -length, h*sign-.004)
                b.x = tip_x*side
                b.y -= .007*hand
                shade = (166+9*row+8*hand if sign > 0 else 144+8*row)+rng.uniform(-8, 7)
                w = (.93/count)*(1+.86*hand)
                s.vane(a, b, V((-.003*side, sign*(.017+.001*row), .002)), w, .0015,
                       V((shade, shade-.5, shade+1)), 12+row, i, normal=sign*Y,
                       tilt=.039*side, asym=.5-.05*side, taper=.135,
                       cuts=[(1, 2), (2, 3), (4, 8)][s.lod])
    if not s.lod:
        return
    # Scapular tract grows obliquely from the back over the wing root.
    for j in range(4):
        for i in range(9):
            t = i/8
            x = .018+.013*j+.027*t
            a = V((x*side, .062-.004*j, .099-.126*t))
            b = V(((.076+.021*j+.034*t)*side, .047-.014*t+.002*j, -.03-.159*t))
            s.vane(a, b, V((.016*side, .019, -.009)), .039-.003*j, .0021,
                   ASH*rng.uniform(.86, 1.15), 15, i+j*9, tilt=.19*side,
                   taper=.29, cuts=(6, 9) if s.lod == 2 else (2, 3))


def model(s):
    s.mantle(muscles, (-.139, -.141, -.286), (.139, .154, .417), .0036, (325, 2350, 12800), down, grow)
    head(s)
    tail_and_feet(s)
    for side in (-1, 1):
        wing(s, side)

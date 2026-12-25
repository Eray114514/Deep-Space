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
    dewlap = ball(x, y-.036-.13*(z-.34), z-.342, .025, .016, .052)
    body = union(body, neck, .042)
    skull = ball(x, y-.061+.035*(z-.35), z-.353, .032, .030, .048)
    cheek = ball(ax-.013, y-.051+.06*(z-.36), z-.354, .0195, .023, .039)
    brow = ball(ax-.018, y-.070+.28*(z-.351), z-.363, .0125, .012, .026)
    face = union(union(skull, cheek, .009), brow, .004)
    commissure = ball(ax-.011, y-.049+.14*(z-.392), z-.384, .0105, .006, .018)
    head = union(union(face, dewlap, .008), commissure, .004)
    socket = ball(ax-.0331, y-EYE.y, z-EYE.z, .0051, .006, .0076)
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
    if z > .29 and (z > .403 or (abs(z-EYE.z)<.011 and abs(y-EYE.y)<.009)):
        return
    flow = -Z + X*(x*1.7)
    if z > .31:
        s.contour(p, n, flow+Y*(.52 if y > .056 else -.12), .006, .0034, .00058, col)
    elif z > .135:
        s.contour(p, n, flow, .013, .006, .0011, col)
    else:
        flank = abs(n.x) > .54 and z < .022 and y < .025
        if flank:
            flow += Y*.73
        s.contour(p, n, flow, .036 if flank else .024, .012, .0021, col)


def head(s):
    # Two webbed mandibular shells, open seam, hooked keratin nail.
    for sign in (-1, 1):
        def sample(u, v):
            angle = (u-.5)*tau*.5
            w = (.0189-.0177*v+.0093*v*v)*sqrt(max(.001, 1-max(0, 6*v-5)**2))
            x = w*sin(angle)
            z = .377+.074*v
            gap = .039+.0031*sin(v*4)+.003*max(0, 5*v-4)**2-.0023*max(0,1-abs(v-.188)*6)**2
            h = (.0244*(1-v)**1.72+.0081+.0014*sin(v*3)) if sign > 0 else .0096*(1-v*.71)
            h *= sqrt(max(.003, 1-max(0, 12*v-11)**2))
            y = gap + sign*(h*cos(angle)+.00066)
            if sign > 0:
                z += .0015*v**3
                y -= .0046*v**5
            c = V((228, 166, 42)) if sign > 0 else V((171, 106, 39))
            n = V((sin(angle), cos(angle)*sign, .38*(1-v)**3+v**10)).normalized()
            if sign > 0:
                # The naris is an oblique recess in the upper mandible.
                hole = ((v-.535)/.082)**2+((abs(u-.5)-.313-.21*(v-.535))/.045)**2
                dimple = max(0,1-hole)**.65
                x *= 1-.148*dimple
                y -= .0013*dimple
                c = c.lerp(V((77,29,9)),min(1,1.4*dimple))
                c *= 1+.08*max(0,1.0-abs(hole-1.42))
            s.vertex(V((x, y, z)), n, c, 4, u, v)
        s.patch((4, 12, 81 if sign>0 else 21)[s.lod], (5, 14, 72 if sign>0 else 24)[s.lod], sample)
    if not s.lod:
        return
    s.sphere((0, .041, .407), (.012, .0016, .034), INK, 5)
    # The cornea is bounded by the palpebral fissure. The two lid margins
    # taper into the canthi and the outer band falls into the orbital hollow.
    for side in (-1, 1):
        def rim(q, lid):
            arch = max(0, 1-q*q)**.67
            return V((side*(.0321-.00095*q-.0015*q*q),
                      EYE.y+(.00447 if lid>0 else -.00368)*arch-.00142*q**3,
                      EYE.z+.0057*q))

        def cornea(u, v):
            q, w = u*2-1, v*2-1
            base = rim(q,-1).lerp(rim(q,1),v)
            base.x += side*.00123*(1-q*q)*(1-w*w)
            n = V((side,w*.72,q*.7+.14)).normalized()
            s.vertex(base,n,V((30,21,15)),6,u,v)
        s.patch(24,12,cornea)
        for lid in (-1,1):
            def lid_edge(u,v):
                q = u*2-1
                base = rim(q,lid)
                thick = v*(.00089+.00132*(1-abs(q)))
                base += V((side*(.00021-.0039*v*v), thick*lid, .0011*q*v))
                n = V((side,(v-.16)*lid, q*.27)).normalized()
                pigment = INK.lerp(V((187,137,53)),min(1,3.8*v))
                s.vertex(base,n,pigment,5,u,v)
            s.patch(24,5,lid_edge)
        s.tube(lambda v: V((side*(.0152-.0066*v), .04+.0022*sin(v*4), .38+.061*v)),
               lambda v: .00054, INK, 5, 18)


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
        s.vane(root, tip, V((side*(.003-.009*t), .014, 0)), .037+.017*t, .0011,
               V((shade, shade-2, shade+1)), 10, i, tilt=side*.030, asym=.5+.09*side,
               taper=.040, split=.75 if i % 4 == 2 else 0, cuts=[(1, 2), (2, 4), (6, 12)][s.lod])
    # Spread outer fingers. Offset on each feather drives its own flexion.
    for i in range(10):
        t = i/9
        x = .403+.154*t
        root = point(x, -.046+.028*t)
        tx = .482+.309*sin(t*1.56)+.004*sin(3.2*i)
        tz = -.124+.212*t**2.03+.003*cos(1.7*i)
        if i == 9:
            tx -= .027
        tip = V((tx*side, height(x)-.024+.026*t*t+.004*sin(2.04*i), tz))
        w = .065-.040*t
        s.vane(root, tip, V((side*(-.008+.015*t), .016-.023*t, .008+.009*t)), w, .0024,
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
    s.mantle(muscles, (-.139, -.141, -.286), (.139, .154, .417), .00325, (325, 2350, 14700), down, grow)
    head(s)
    tail_and_feet(s)
    for side in (-1, 1):
        wing(s, side)

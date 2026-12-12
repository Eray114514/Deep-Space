"""Field bay liner in ship metres, aisle faces at x = ±2.68."""

from math import cos, sin, pi
from .surfacing import metric_uv


def build(k):
    for side in (-1, 1):
        fit_side(k, side)


def fit_side(k, s):
    out, right, up = (-s, 0, 0), (0, 0, s), (0, 1, 0)
    # Back the line runs with a single rail. Saddles fasten to the rail,
    # leaving both halves of each split collar visible below the cove.
    def face(key, x, y, z, w, h, depth, r=.004):
        return k.box(key, (depth, h, w), (s*(x+depth/2), y, z), bevel=r)

    def label(text, x, y, z, h):
        k.label(text, h, (s*x, y, z), right, up, 'decalLight')

    def lock(x, y, z):
        origin = (s*x, y, z)
        k.rev('rubber', [(0,0),(.016,0),(.016,.002),(.013,.004),(0,.004)], origin, out, 16)
        k.rev('metal', [(0,.003),(.011,.003),(.010,.006),(0,.006)], origin, out, 16)
        face('metalDark', x-.007, y, z, .014, .003, .002, .0006)

    # Millimetre seams, captive fasteners and compressible edge protection.
    for i in range(7):
        z = 5.98 + 1.35*i
        sheet = k.box('panelGrey', (.12,2.42,1.31), (s*2.74,1.25,z), bevel=.015)
        metric_uv(sheet)
        if i >= 2:
            face('trim', 2.657, 1.10, z+.675, .054, 2.09, .14)
        if i < 2 or (s < 0 and i in (3,4)):
            continue
        for dz in (-.57,.57):
            for y in (.376,1.762):
                lock(2.681, y, z+dz)
        # Removable anti-scuff lining below the rail, behind the cargo.
        if i >= 5:
            face('rubber', 2.658, .558, z, 1.08, .43, .025, .009)
            metric_uv(face('wallPanel', 2.643, .56, z, 1.035, .39, .018, .008))
            for dz in (-.475,.475):
                lock(2.644, .56, z+dz)

    face('metalDark', 2.663, 1.99, 10.245, 9.0, .282, .036)
    for y in (1.92, 2.06):
        k.tube('metal', [(s*2.60,y,5.67),(s*2.60,y,14.685)], .032, 28)
        # Compression fittings and a bulkhead return at the ramp.
        for z in (8.64, 12.02, 14.54):
            k.rev('metalDark', [(.031,0),(.043,.008),(.043,.128),(.031,.136)],
                  (s*2.60,y,z), (0,0,1), 24)
            for d in (.014,.09):
                k.rev('metal', [(.040,0),(.052,.006),(.052,.028),(.040,.034)],
                      (s*2.60,y,z+d), (0,0,1), 8)
            k.rev('paintYellow' if y>2 else 'accent', [(.043,0),(.044,.002),(.044,.020),(.043,.022)],
                  (s*2.60,y,z+.057), (0,0,1), 20)
    face('trim', 2.538, 1.99, 14.733, .132, .324, .147, .017)
    for z in (6.11, 7.54, 8.97, 10.31, 11.70, 13.11, 14.29):
        face('metalDark', 2.587, 1.99, z, .072, .319, .078, .008)
        for y in (1.92, 2.06):
            k.rev('trim', [(.031,0),(.046,.004),(.046,.060),(.031,.064)],
                  (s*2.60,y,z-.032), (0,0,1), 24)
        for y in (1.86, 2.12):
            k.bolt((s*2.588,y,z), out, .011)
    # A continuous restraint track, uninterrupted across the adjoining aft cells.
    z0 = 11.55 if s < 0 else 8.64
    z1 = 14.69
    for y, x, h, key in ((.884,2.648,.134,'rubber'),(.884,2.624,.104,'metalDark'),
                         (.849,2.610,.030,'metal'),(.919,2.610,.030,'metal')):
        face(key, x, y, (z0+z1)/2, z1-z0, h, .036)
    for i in range(int((z1-z0)/.32)):
        z = z0+.165+.32*i
        face('metalDark', 2.599, .884, z, .106, .119, .034, .008)
        k.bolt((s*2.60,.884,z), out, .014)
    # The wall beside the core scanner carries the closed-loop sample chiller.
    if s > 0:
        face('metalDark', 2.646, 1.548, 6.963, 1.048, .497, .042, .017)
        for i in range(2):
            z = 6.73+.477*i
            face('rubber', 2.637, 1.53, z, .44, .29, .012)
            for j in range(7):
                face('metal', 2.617, 1.414+j*.038, z, .404, .015, .026)
        label('CORE   /   THERMAL RETURN', 2.646, 1.734, 6.964, .026)
        for z in (10.03, 11.38):
            face('rubber', 2.657, 1.398, z, 1.10, .744, .032, .014)
            face('equipment-enamel', 2.629, 1.398, z, 1.066, .709, .035, .013)
            separator = z-.221
            face('trim', 2.620, 1.383, separator, .012, .532, .012)
            label('28 VDC' if z < 11 else '115 VAC',2.629,1.623,z-.361,.039)
            label('AUXILIARY' if z < 11 else 'SHORE IN',2.629,1.553,z-.361,.021)
            for dz in (-.478,.478):
                for y in (1.104,1.691):
                    lock(2.63,y,z+dz)
            # Contact plugs inside a recessed bezel, with captive leashes.
            for j in range(2):
                cz = z-.023+.302*j
                o = (s*2.631,1.407,cz)
                k.rev('metalDark', [(0,0),(.132,0),(.132,.014),(.116,.026),(0,.026)], o, out, 36)
                k.rev('metal', [(.075,.026),(.101,.026),(.101,.059),(.087,.072),(.075,.072)], o, out, 36)
                k.rev('rubber', [(0,.031),(.077,.031),(.077,.091),(.061,.098),(0,.098)], o, out, 36)
                face('trim',2.521,1.407,cz,.095,.025,.016,.005)
                for a in range(4):
                    angle = .76+a*pi/2
                    k.bolt((s*2.611,1.407+.110*cos(angle),cz+.110*sin(angle)),out,.009)
                k.tube('rubber',[(s*2.55,1.36,cz),(s*2.539,1.29,cz-.03),(s*2.543,1.24,cz-.072),
                                 (s*2.58,1.23,cz-.115),(s*2.63,1.26,cz-.123)],.006,10)
                label('J'+('1' if z < 11 else '2')+str(j+1),2.629,1.627,cz,.032)
            face('trim', 2.615, 1.332, z-.364, .164, .225, .018)
            for j in range(5):
                face('metal',2.60,1.26+j*.037,z-.364,.124,.014,.017)
    # A low-profile air return forward of the ramp, removable from the aisle.
    cz = 12.73 if s < 0 else 14.08
    face('rubber', 2.653, 1.389, cz, 1.107, .750, .037,.017)
    face('panelDark', 2.634, 1.389, cz, 1.064, .707, .024,.010)
    label('HOLD   /   AIR RETURN', 2.634, 1.63, cz, .034)
    for dz in (-.48,.48):
        for y in (1.10,1.68):
            lock(2.635, y, cz+dz)
    for j in range(10):
        face('metal', 2.597, 1.142+.044*j, cz, .866, .018, .043)
    face('trim', 2.591, 1.34, cz-.186, .029, .502, .048)
    # Loading crew grab handle. Two cast feet support a bent tube.
    cz = 14.08 if s < 0 else 12.73
    face('metalDark', 2.659, 1.402, cz, .386, .76, .028, .009)
    for y in (1.137,1.666):
        face('metal', 2.614, y, cz, .228, .128, .05, .014)
        for dz in (-.079,.079):
            k.bolt((s*2.614,y,cz+dz),out,.014)
    k.tube('metal',[(s*2.64,1.137,cz),(s*2.544,1.137,cz),(s*2.504,1.145,cz),
                    (s*2.479,1.169,cz),(s*2.470,1.207,cz),(s*2.470,1.596,cz),
                    (s*2.479,1.634,cz),(s*2.504,1.658,cz),(s*2.544,1.666,cz),
                    (s*2.64,1.666,cz)], .023, 24)
    k.rev('rubber', [(.022,0),(.028,.008),(.028,.31),(.022,.318)],
          (s*2.47,1.24,cz), up, 28)
    for y in (1.229,1.56):
        k.rev('paintYellow', [(.022,0),(.028,.003),(.028,.016),(.022,.019)],
              (s*2.47,y,cz), up, 28)
    label('03   /   '+('PORT' if s<0 else 'STBD'), 2.68, 1.647, cz+.391*s, .038)

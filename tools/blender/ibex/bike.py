"""IBEX, a downhill bicycle with jets, piece by piece.

  blender -b --factory-startup --python-exit-code 1 -P tools/blender/ibex/bike.py -- [views] [--samples n] [--width n]

Places are the game's (x to the right, y up, -z ahead), the numbers those of
src/surface/ibex/shape.js: both wheels hang at the end of their travel. Every
piece that moves by itself is a `moving` group about the point it moves about.
"""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import form_lean                  # (fewer sides on what is small, before anything is drawn)
from sculpt import *

WHEEL, TUBE = .372, .031
BB, REAR, FRONT, PIVOT = (0, .352, 0), (0, .372, .440), (0, .372, -.815), (0, .500, .015)
HEAD = rad(63); UX, UZ = sin(HEAD), cos(HEAD); RAKE = .046
STEER = (0, FRONT[1]-RAKE*UZ, FRONT[2]+RAKE*UX)
CRANK, PEDAL, GRIP, WAY = .165, .152, (.338, 1.086, -.437), (.986, .087, .139)
SADDLE, POST = (0, .925, .180), (0, .885, .466)
HORN, MOUNT = (0, .660, -.005), (0, .735, -.205)
REST = math.hypot(HORN[1]-MOUNT[1], HORN[2]-MOUNT[2])
JET, MOUTH, NOSE = (.098, .640, .395), .062, (.054, .930, -.364)
AX = (0, UX, UZ)
axis = lambda t, x=0: (x, STEER[1]+UX*t, STEER[2]+UZ*t)          # up the steering axis
leg = lambda t, x=0: (x, FRONT[1]+UX*t, FRONT[2]+UZ*t)           # up a fork leg, from the axle
ACROSS = (0, UX, -UZ)                                             # (design axes) square to that axis, fore and aft
off = lambda p, q: tuple(a-b for a, b in zip(p, q))


def about(p):
    return moving_at(p)


@contextmanager
def moving_at(p, label=None):
    with moving(label, D(*p)) as g: yield g


def words(skin, text, at, way, along, size, ma, tracking=1.05, lift=.0007):
    """Letters laid on a skin, read as one looks along `way`."""
    w = D(*way).normalized(); r = D(*along); r = (r-w*r.dot(w)).normalized(); u = r.cross(w).normalized()
    ob = text3(text, (0, 0, 0), (1, 0, 0), (0, 1, 0), size, ma, tracking)
    bpy.context.view_layer.update()
    flat = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    vs = []
    for v in flat.vertices:
        q, n = skin._cast(D(*at)+r*v.co.x+u*v.co.y, w)
        vs.append(q+n*lift)
    f = [tuple(p.vertices) for p in flat.polygons if p.normal.z > .5]
    bpy.data.objects.remove(ob); bpy.data.meshes.remove(flat)
    ob = mesh('Stencil | '+text, vs, f, ma, sm=False, fix=False)
    if ob.data.polygons and sum((p.normal*p.area for p in ob.data.polygons), V((0, 0, 0))).dot(w) > 0: ob.data.flip_normals()
    return ob


def flank(skin, name, s, zy, ma, x=.12, **kw):
    """A cover on one side: its outline told as (z, y)."""
    z0, y0 = sum(p[0] for p in zy)/len(zy), sum(p[1] for p in zy)/len(zy)
    return skin.plate(name, (s*x, y0, z0), (-s, 0, 0), (0, 1, 0), [(-s*(z-z0), y-y0) for z, y in zy], ma, **kw)


def pin(at, x0, x1, r, ma, b=.0012, n=40, s=1):
    cyl('Pin', D(s*x0, at[1], at[2]), D(s*x1, at[1], at[2]), r, ma, b, n)


def cap_bolt(at, s, x, r=.0085, ma='dark steel'):
    """The end of an axle: a dished cap and its socket."""
    lathe('Cap', (s*x, at[1], at[2]), (s, 0, 0), [(-.004, r*1.25), (.0004, r*1.25), (.0016, r*1.12), (.0018, r*.92), (.0006, r*.72), (.0006, 0), (-.004, 0)], ma, 36)
    disc('Hex socket', D(s*(x+.0007), at[1], at[2]), D(s, 0, 0), r*.50, .0006, 'onyx', 0, 6)


# ---- frame -----------------------------------------------------------------------
def frame():
    b = Body((0, .27, -.52), (.125, 1.06, .44))
    b.add([(0, .967, -.474, .029, .036), (0, .927, -.404, .032, .035), (0, .848, -.316, .036, .043), (0, .737, -.226, .041, .050), (0, .612, -.142, .044, .053), (0, .492, -.064, .044, .047), (0, .400, -.012, .042, .042)], 3.4, 0)
    b.add([(0, 1.004, -.445, .023, .023), (0, .966, -.360, .024, .021), (0, .905, -.240, .0245, .0205), (0, .838, -.112, .024, .0205), (0, .780, -.004, .0235, .021), (0, .744, .062, .023, .023)], 3.2, .030)
    b.add([(0, .380, .0, .037, .036), (0, .460, -.002, .036, .028), (0, .550, .002, .032, .024), (0, .630, .024, .0275, .022), (0, .700, .059, .0235, .0215), (0, .762, .0915, .0205, .0205)], 2.8, .026)
    b.add([(*axis(.650), .0275, .0275), (*axis(.700), .0262, .0262), (*axis(.758), .0268, .0268)], 2, .022)
    b.add([(-.01, *BB[1:], .058, .058), (.034, *BB[1:], .058, .058), (.043, *BB[1:], .054, .054)], 2.0, .024, (0, 1, 0))
    b.add([(-.01, *PIVOT[1:], .031, .031), (.0335, *PIVOT[1:], .031, .031)], 2, .016, (0, 1, 0))
    # the booms that hold the engines clear of the wheel
    b.add([(.012, .722, .058, .012, .018), (.044, .708, .128, .0085, .0175), (.064, .686, .215, .0080, .0165), (.0705, .662, .305, .0085, .0185), (.0710, .642, .372, .0095, .0235), (.0710, .640, .395, .0095, .0240)], 3.0, .016)
    # cheeks for the small ones
    b.add([(.036, .958, -.372, .0165, .019), (.044, .930, -.364, .0185, .020), (.036, .902, -.352, .0165, .019)], 2.4, .016)
    # shock mount: two ears under the top tube
    b.add([(0, .760, -.226, .019, .024), (0, .748, -.212, .019, .018)], 3, .014)
    b.cut([(-.02, .730, -.196, .0125, .030), (.0125, .735, -.205, .0002, .030)], 6, .001)
    b.cut([(0, .700, -.150, .0125, .034), (0, .735, -.202, .0125, .021)], 6, .002)
    # where its shells are bonded: behind the head, over the gearbox, at the yoke
    for a, q in (((0, .905, -.372), (0, .885, -.350)), ((0, .945, -.318), (0, .938, -.300)), ((0, .455, -.045), (0, .470, -.055)), ((0, .497, -.001), (0, .520, .0)), ((0, .757, .036), (0, .764, .022))): b.groove(a, q)
    skin = b.skin('Frame | monocoque', 'shell', 11500)
    HEADSET = [(-.0042, .0236), (-.0042, .0290), (-.0030, .0302), (.0020, .0302), (.0036, .0288), (.0050, .0262), (.0050, .0236)]
    lathe('Head | lower cup', axis(.648), AX, HEADSET, 'machined', 56)
    lathe('Head | upper cup', axis(.762), AX, [(z, r-.0008) for z, r in HEADSET], 'machined', 56)
    # the cell in the down tube: a cover either side, a lid on top of it, latches
    cell = rounded([(-.318, .872), (-.352, .836), (-.168, .588), (-.092, .505), (-.076, .548), (-.150, .666), (-.256, .800)], .022, 6)
    for s in SIDES:
        flank(skin, 'Cell | cover', s, cell, 'graphite', lift=.0014, rim=.0016)
        flank(skin, 'Cell | flash', s, rounded([(-.196, .690), (-.226, .664), (-.150, .562), (-.125, .584)], .006), 'ochre', lift=.0022, rim=.0008)
        for z, y in ((-.330, .846), (-.262, .784), (-.098, .522), (-.166, .604), (-.182, .690)):
            skin.bolt((s*.12, y, z), (-s, 0, 0), .0034, 'steel', lift=.0014)
        words(skin, 'IBEX', (s*.12, .905, -.247), (-s, 0, 0), (0, .485*s, -.875*s), .0205, 'print', 1.35, .0010)
        words(skin, 'XR-9  29 × 2.5', (s*.12, .768, .014), (-s, 0, 0), (0, .53*s, -.85*s), .0062, 'stencil', 1.2, .0009)
        words(skin, 'CRYO 2.4', (s*.12, .742, -.262), (-s, 0, 0), (0, .80*s, -.60*s), .0078, 'print', 1.15, .0019)
        # the gearbox: a machined face with its ring of screws
        flank(skin, 'Gearbox | face', s, [(.050*cos(tau*k/56), .352+.050*sin(tau*k/56)) for k in range(56)], 'dark steel', lift=.0030, rim=.0022)
        for k in range(8):
            a = tau*(k+.5)/8
            skin.bolt((s*.12, .352+.0435*sin(a), .0435*cos(a)), (-s, 0, 0), .0031, 'steel', lift=.0030)
        lathe('Gearbox | seal', (s*.0445, *BB[1:]), (s, 0, 0), [(-.004, .0200), (.0040, .0200), (.0052, .0188), (.0052, .0150), (.0036, .0140), (-.004, .0140)], 'machined', 48)
        cap_bolt(PIVOT, s, .0590, .0125, 'machined')
        # boom ends: a ring round the bearing the bell turns in, welded on
        lathe('Boom | bearing', (s*.0790, *JET[1:]), (s, 0, 0), [(-.0085, .0262), (-.0060, .0275), (-.0008, .0275), (.0010, .0258), (.0010, .0205), (-.0085, .0205)], 'steel', 48)
        bead('Boom | weld', (s*.0708, *JET[1:]), (s, 0, 0), .0266, 'dark steel', .0016)
        skin.bolt((s*.12, .690, .200), (-s, 0, 0), .0026, 'steel'); skin.bolt((s*.12, .705, .140), (-s, 0, 0), .0026, 'steel')
        # its fuel comes along the boom in braid, under saddles
        tube('Line | fuel', [(s*.030, .735, .040), (s*.052, .732, .110), (s*.073, .710, .190), (s*.0825, .684, .280), (s*.0835, .668, .345), (s*.0870, .662, .376)], .0034, 'cable', 10)
        for y, z, x in ((.7265, .135, .058), (.6955, .245, .0795)):
            box('Line | saddle', D(s*x, y, z), (.0105, .009, .0100), 'dark steel', .0016, Euler((-.25, 0, 0)))
        # the small jets: a throat up and one down
        for e in SIDES:
            lathe('Nose jet | bell', (s*NOSE[0], NOSE[1]+e*.034, NOSE[2]-e*.004), (0, e, 0), [(-.010, .0092), (-.002, .0078), (.004, .0084), (.0110, .0104), (.0122, .0102), (.0110, .0094), (.004, .0068), (-.002, .0058), (-.004, .0058)], 'hot steel', 32)
            lathe('Nose jet | throat', (s*NOSE[0], NOSE[1]+e*.031, NOSE[2]-e*.004), (0, e, 0), [(0, 0), (0, .0060), (.0008, .0060), (.0008, 0)], 'plume', 20)
            lathe('Nose jet | collar', (s*NOSE[0], NOSE[1]+e*.0265, NOSE[2]-e*.0035), (0, e, 0), [(-.004, .0135), (.002, .0135), (.0036, .0120), (.0036, .0085), (-.004, .0085)], 'dark steel', 32)
        # shock ear bolt
        pin(MOUNT, .0135, .0225, .0088, 'machined', s=s); cap_bolt(MOUNT, s, .0228, .0062)
    # what the stones hit: a ribbed shoe under the gearbox and the first of the down tube
    shoe = rounded([(-.030, -.052), (.030, -.052), (.031, .060), (.020, .112), (-.020, .112), (-.031, .060)], .010)
    skin.plate('Shoe | bash', (0, .300, -.012), (0, .86, .51), (0, .51, -.86), shoe, 'graphite', lift=.0042, rim=.0022)
    for k in range(6):
        t = -.036+.0235*k
        skin.plate('Shoe | rib', (0, .300+t*.51, -.012-t*.86), (0, .86, .51), (0, .51, -.86), rounded([(-.022, -.0022), (.022, -.0022), (.022, .0022), (-.022, .0022)], .002, 2), 'ochre' if k == 5 else 'dark steel', lift=.0064, rim=.0010)
    # seat clamp
    p = lambda t: (0, .762+POST[1]*t, .0915+POST[2]*t)
    lathe('Seat | collar', p(-.012), POST, [(-.0040, .0212), (-.0040, .0232), (-.0028, .0242), (.0105, .0242), (.0120, .0230), (.0128, .0198), (.0150, .0186), (.0158, .0165), (-.0040, .0165)], 'machined', 48)
    box('Seat | clamp ear', D(0, .768, .118), (.0165, .013, .011), 'machined', .0016, Euler((-.48, 0, 0)))
    disc('Seat | clamp bolt', D(.0092, .768, .1195), D(1, 0, 0), .0034, .0030, 'dark steel', .0005, 16)
    # a tail light in the yoke, a bleed port, and the port of the cell
    box('Tail | light', D(0, .7180, .0865), (.0150, .0036, .0075), 'lamp red', .0010, Euler((-.48, 0, 0)))
    lathe('Cell | filler', (0, .952, -.292), (0, .87, -.49), [(-.010, .0125), (-.004, .0125), (.0028, .0125), (.0044, .0112), (.0044, .0074), (.0022, .0066), (.0022, 0), (-.010, 0)], 'machined', 40)
    for k in range(5): box('Cell | gauge', D(0, .9315-.0132*k, -.2545+.0225*k), (.0040, .0105, .0010), 'lamp warm' if k < 4 else 'onyx', 0, Euler((-.53, 0, 0)))
    tube('Hose | rear brake', [(-.020, .985, -.425), (-.027, .955, -.370), (-.0285, .905, -.262), (-.0285, .840, -.140), (-.0275, .778, -.030), (-.036, .690, .020), (-.050, .600, .030), (-.052, .545, .045)], .0024, 'rubber', 8)
    for y, z in ((.931, -.318), (.8725, -.2), (.809, -.085)): box('Hose | clip', D(-.0275, y, z), (.0070, .0100, .0072), 'dark steel', .0012, Euler((-.5, 0, 0)))


# ---- the rear arm ------------------------------------------------------------------
def arm():
    b = Body((0, .33, -.03), (.095, .69, .475))
    b.add([(.0445, .500, .010, .0085, .024), (.0535, .511, .070, .0085, .028), (.0600, .500, .150, .0088, .0285), (.0660, .462, .262, .0088, .0245), (.0710, .411, .362, .0088, .0200), (.0730, .374, .438, .0090, .0215)], 3.4, 0)
    b.add([(.0352, *PIVOT[1:], .030, .030), (.0545, *PIVOT[1:], .030, .030), (.0580, *PIVOT[1:], .0265, .0265)], 2, .010, (0, 1, 0))
    b.add([(-.01, .5300, .0700, .0135, .0170), (.030, .5290, .0710, .0135, .0175), (.055, .5180, .0760, .0150, .0220)], 2.8, .020, (0, 1, 0))
    b.add([(.0455, .505, .010, .0062, .019), (.0440, .580, .001, .0058, .0145), (.0370, .640, -.004, .0058, .0135), (.0310, *HORN[1:], .0058, .0135)], 2.8, .010)
    b.add([(.0215, *HORN[1:], .0135, .0135), (.0365, *HORN[1:], .0135, .0135)], 2, .004, (0, 1, 0))
    b.add([(.0600, *REAR[1:], .0255, .0255), (.0800, *REAR[1:], .0255, .0255)], 2, .008, (0, 1, 0))
    # lightened along its inside of the bend
    b.cut([(.080, .492, .128, .012, .0085), (.082, .474, .200, .010, .0105), (.086, .446, .278, .012, .0060)], 2.2, .004)
    skin = b.skin('Arm | shell', 'fibre', 6600)
    for s in SIDES:
        cap_bolt(REAR, s, .0808, .0150, 'machined')
        cap_bolt(HORN, s, .0372, .0060)
        if s < 0: flank(skin, 'Arm | guard', s, rounded([(.066, .5250), (.150, .5140), (.232, .4880), (.226, .4720), (.146, .4960), (.066, .5060)], .005), 'ochre', lift=.0011, rim=.0008)
        words(skin, 'IBEX' if s < 0 else 'HIGH PIVOT', (s*.12, .4555 if s < 0 else .4720, .276 if s < 0 else .205), (-s, 0, 0), (0, .40*s, -.915*s), .0085, 'print', 1.25, .0004 if s < 0 else .0037)
    # the drive runs shut in, on the right: its case, and the lid over the rear wheel's gear
    case = rounded([(.052, .5305), (.110, .5275), (.200, .5045), (.300, .4600), (.392, .4095), (.386, .3860), (.292, .4320), (.192, .4745), (.106, .4925), (.050, .4905)], .009)
    flank(skin, 'Drive | case', 1, case, 'graphite', lift=.0034, rim=.0020)
    for z, y in ((.060, .5215), (.150, .5110), (.245, .4770), (.336, .4320), (.380, .3965), (.262, .4530), (.165, .4910), (.060, .4995)): skin.bolt((.13, y, z), (-1, 0, 0), .0027, 'steel', lift=.0034)
    lathe('Drive | lid', (.0815, *REAR[1:]), (1, 0, 0), [(-.004, .0290), (.0046, .0290), (.0060, .0276), (.0060, .0190), (.0042, .0178), (-.004, .0178)], 'machined', 56)
    # brake: a caliper over the disc on the left, its hose down inside the arm
    caliper((-.0500, .4505, .3480), (0, .73, -.68), 'Rear brake')
    tube('Hose | rear brake', [(-.0520, .545, .045), (-.0560, .540, .080), (-.0540, .530, .150), (-.0560, .500, .240), (-.0560, .474, .308), (-.0540, .4650, .3330)], .0024, 'rubber', 8)


def caliper(at, away, name):
    """Two halves over a disc that turns in the plane x = at.x; `away` from the axle."""
    a = D(*away).normalized(); t = X.cross(a).normalized(); c = D(*at)
    q = Matrix((X, t, a)).transposed().to_quaternion()
    for s in SIDES:
        poly(name+' | half', [c+t*u+a*v+X*(s*.0030) for u, v in rounded([(-.026, -.012), (.026, -.012), (.024, .010), (.012, .017), (-.012, .017), (-.024, .010)], .005, 3)], 'graphite', .0012, X*(s*.0125))
        for u in (-.0115, .0115): disc(name+' | piston', c+t*u+a*.0005+X*(s*.0162), X*s, .0078, .0022, 'machined', .0006, 28)
    box(name+' | bridge', c+a*.0125, (.028, .030, .006), 'ochre', .0012, q)
    for u in (-.0195, .0195): screw(c+t*u+a*.0095+X*-.0152, -X, .0028, 'steel')
    lathe(name+' | banjo', (at[0], at[1]+away[1]*.019, at[2]+away[2]*.019), away, [(-.004, .0052), (.003, .0052), (.004, .0040), (.004, 0), (-.004, 0)], 'machined', 20)


# ---- fork ---------------------------------------------------------------------------
LEG = .0745
def fork():
    b = Body((0, .55, -.70), (.115, 1.12, -.36), .0016)
    b.add([(0, *axis(.622)[1:], .030, .0165), (.030, *[lerp(p, q, .35) for p, q in zip(axis(.622)[1:], leg(.606)[1:])], .027, .0165), (.058, *leg(.606)[1:], .0265, .0175), (LEG, *leg(.606)[1:], .029, .0190)], 3.0, 0, ACROSS)
    b.add([(*leg(.560, LEG), .0278, .0278), (*leg(.634, LEG), .0278, .0278)], 2, .010)
    b.cut([(0, *[lerp(p, q, .62) for p, q in zip(axis(.640)[1:], leg(.640)[1:])], .012, .008), (.046, *leg(.632)[1:], .010, .007)], 2.4, .004, ACROSS)
    skin = b.skin('Fork | crown', 'graphite', 3600)
    for s in SIDES:
        # outer tubes: thick at the crown, a wiper at the foot
        lathe('Fork | outer', leg(.262, s*LEG), AX, [(0, .0222), (0, .0243), (.012, .0246), (.090, .0246), (.250, .0258), (.312, .0266), (.360, .0266), (.360, .0222)], 'shell', 56)
        lathe('Fork | wiper', leg(.262, s*LEG), AX, [(-.0165, .0210), (-.0160, .0232), (-.0100, .0246), (-.0040, .0252), (.0010, .0252), (.0010, .0210)], 'rubber', 48)
        lathe('Fork | ring', leg(.2785, s*LEG), AX, [(0, .0247), (0, .0256), (.0060, .0256), (.0060, .0247)], 'ochre', 48)
        for t in (.420, .424): lathe('Fork | line', leg(t, s*LEG), AX, [(0, .0250), (0, .02635), (.0013, .02635), (.0013, .0250)], 'print', 48)
        lathe('Fork | top cap', leg(.634, s*LEG), AX, [(-.006, .0278), (.0020, .0276), (.0038, .0262), (.0038, .0168), (.0070, .0160), (.0100, .0148), (.0100, .0060), (.0080, .0052), (.0080, 0), (-.006, 0)], 'machined' if s > 0 else 'ochre', 48)
        for k in range(10):
            a = tau*k/10
            c = D(*leg(.6385, s*LEG)); e1, e2 = X, D(*ACROSS_GAME)
            box('Fork | knurl', c+(e1*cos(a)+e2*sin(a))*.0214, (.0022, .0022, .0014), 'dark steel', .0004)
        # the crown pinches each leg
        for t in (.594, .617):
            q = leg(t, s*LEG); n = ACROSS_GAME
            screw(D(q[0]+s*.012, q[1]+n[1]*.0262, q[2]+n[2]*.0262), D(0, *n[1:]), .0036, 'steel')
        words(Tube(leg(.45, s*LEG), s), 'IBEX 200', leg(.47, s*(LEG+.03)), (-s, 0, 0), (0, UX*s, UZ*s) if s > 0 else (0, UX, UZ), .0088, 'print', 1.2)
    lathe('Fork | steerer', axis(.640), AX, [(0, .0235), (0, .0262), (.0035, .0262), (.0035, 0), (0, 0)], 'machined', 48)
    # stem: a clamp on the steerer and one on the bar
    c = (0, 1.0720, -.4610)
    b = Body((0, 1.00, -.50), (.045, 1.11, -.38), .0012)
    b.add([(*axis(.771), .0215, .0215), (*axis(.806), .0212, .0212)], 2, 0)
    b.add([(0, *axis(.789)[1:], .016, .0140), (0, 1.0650, -.4440, .0225, .0135)], 3, .010)
    b.add([(-.01, *c[1:], .0205, .0205), (.0265, *c[1:], .0205, .0205)], 2, .009, (0, 1, 0))
    b.cut([(0, *[p for p in (1.066, -.4400)], .0060, .022), (0, 1.0655, -.4420, .0060, .022)], 2, .003)
    stem = b.skin('Stem | body', 'graphite', 2600)
    f = (0, .454, -.891)
    for s in SIDES:
        for e in SIDES:
            q = (s*.0205, c[1]+f[1]*.012+e*.891*.0152, c[2]+f[2]*.012+e*.454*.0152); stem.bolt((q[0], q[1]+f[1]*.05, q[2]+f[2]*.05), off((0, 0, 0), f), .0031, 'steel')
        stem.bolt((s*.06, axis(.780)[1], axis(.780)[2]+.013), (-s, 0, 0), .0030, 'steel'); stem.bolt((s*.06, axis(.797)[1], axis(.797)[2]+.013), (-s, 0, 0), .0030, 'steel')
    for s in SIDES: box('Stem | split', D(s*.0002, *[p+q*.0006 for p, q in zip(c[1:], f[1:])]), (.054, .0412, .0010), 'void', 0, Euler((rad(-63), 0, 0)))
    lathe('Stem | top cap', axis(.806), AX, [(-.002, .0212), (.0030, .0206), (.0046, .0190), (.0046, .0060), (.0030, .0050), (.0030, 0), (-.002, 0)], 'ochre', 48)
    # a dial between the clamps: how fast, how much is left
    box('Dial | case', D(0, 1.0985, -.4500), (.044, .034, .0105), 'graphite', .0036, Euler((rad(-14), 0, 0))); box('Dial | glass', D(0, 1.1035, -.4490), (.0385, .0275, .0030), 'LCD dark', .0008, Euler((rad(-14), 0, 0)))
    for k in range(7): box('Dial | bar', D(-.0140+.0046*k, 1.1058+.0008, -.4455), (.0034, .0055, .0004), 'ice' if k < 5 else 'lowlight', 0, Euler((rad(-14), 0, 0)))
    for k, (x, w) in enumerate(((-.0085, .0075), (.0015, .0075), (.0105, .0045))): box('Dial | figure', D(x, 1.1034, -.4555), (w, .0085, .0004), 'white', 0, Euler((rad(-14), 0, 0)))
    # lamp under it
    lathe('Lamp | body', (0, 1.0420, -.4900), (0, -.10, -1), [(-.020, .0080), (-.014, .0135), (.006, .0150), (.0135, .0150), (.0150, .0138), (.0150, .0122), (-.020, 0)], 'graphite', 40)
    lathe('Lamp | lens', (0, 1.0406, -.5040), (0, -.10, -1), [(0, .0124), (.0012, .0100), (.0018, .0050), (.0018, 0), (0, 0)], 'lamp', 32)
    tube('Bar', [(-.268, *at_bar(.268)), (-.200, 1.0742, -.4562), (-.110, 1.0722, -.4606), (-.045, *c[1:]), (.045, *c[1:]), (.110, 1.0722, -.4606), (.200, 1.0742, -.4562), (.268, *at_bar(.268))], [.0111, .0114, .0140, .0172, .0172, .0140, .0114, .0111], 'fibre', 18, .026)
    for s in SIDES:
        w = (s*WAY[0], *WAY[1:])
        g = lambda x: (s*x, *at_bar(x))
        rows = [(-.0670, .0118), (-.0670, .0172), (-.0655, .0182), (-.0590, .0182), (-.0575, .0172), (-.0570, .0157)]
        for k in range(14): rows += [(-.0555+.0083*k, .0157), (-.0535+.0083*k, .0166), (-.0500+.0083*k, .0166), (-.0482+.0083*k, .0157)]
        rows += [(.0610, .0160), (.0640, .0180), (.0672, .0184), (.0690, .0172), (.0690, 0)]
        lathe('Grip', (s*GRIP[0], *GRIP[1:]), w, rows, 'rubber', 18)
        lathe('Grip | lock', g(.2745), w, [(0, .0118), (0, .0176), (.0010, .0184), (.0066, .0184), (.0076, .0176), (.0076, .0118)], 'ochre', 36)
        lathe('Grip | end', g(.4062), w, [(0, .0130), (0, .0150), (.0022, .0142), (.0022, .0050), (.0008, .0044), (.0008, 0)], 'machined', 28)
        # the brake's clamp and its cylinder along the bar, ahead of it
        q = g(.2360); lathe('Brake | clamp', q, w, [(-.0060, .0118), (-.0060, .0158), (-.0050, .0166), (.0050, .0166), (.0060, .0158), (.0060, .0118)], 'graphite', 32)
        a_, b_ = (s*.176, 1.0660, -.4835), (s*.2420, 1.0690, -.4800)
        tube('Brake | cylinder', [a_, tuple(lerp(p, r, .5) for p, r in zip(a_, b_)), b_], [.0072, .0090, .0092], 'graphite', 18, b=.0008)
        lathe('Brake | cap', a_, off(a_, b_), [(-.002, .0072), (.0045, .0072), (.0058, .0060), (.0058, 0)], 'machined', 24)
        box('Brake | reservoir', D(s*.212, 1.0775, -.4800), (.044, .0165, .0088), 'dark steel', .0026, Euler((0, s*.05, 0)))
        for x in (.197, .227): screw(D(s*x, 1.0822, -.4800), Z, .0021, 'steel')
        box('Brake | arm', D(s*.2380, 1.0720, -.4690), (.0100, .0200, .0100), 'graphite', .0020)
        lathe('Brake | pivot', (s*.2320, 1.0760, -.4930), (0, 1, 0), [(-.0125, 0), (-.0125, .0054), (.0010, .0054), (.0020, .0044), (.0020, 0)], 'machined', 24)
        # hoses from there: the left one down to the front wheel, the right one into the frame
        tube('Hose | brake', [(s*.171, 1.0655, -.4845), (s*.135, 1.0600, -.5020), (s*.070, 1.0380, -.5260), (s*.044, .985, -.5150), (s*.050, .930, -.5600)] if s < 0 else [(s*.171, 1.0655, -.4845), (s*.130, 1.0610, -.5010), (s*.060, 1.0400, -.5080), (s*.028, 1.0200, -.4720), (s*.012, 1.020, -.452)], .0024, 'rubber', 8)
    return b


ACROSS_GAME = (0, -UZ, UX)          # square to the steering axis, backward
def at_bar(x): return (GRIP[1]+(x-GRIP[0])*WAY[1]/WAY[0], GRIP[2]+(x-GRIP[0])*WAY[2]/WAY[0])


class Tube:
    """A round tube to lay words on, in place of a skin."""
    def __init__(s, c, side): s.c, s.side = D(*c), side; s.w = D(*AX)
    def _cast(s, o, w):
        p = o-s.c; p = p-s.w*p.dot(s.w); base = o-p
        n = p.normalized(); return base+n*.0262, n


def lower():
    for s in SIDES:
        lathe('Leg | inner', leg(.030, s*LEG), AX, [(0, .0204), (.500, .0204), (.500, .0150), (0, .0150)], 'rod', 48)
        b = Body((s*LEG-.035, .325, -.86), (s*LEG+.035, .47, -.755), .0015, mirror=False)
        b.add([(*leg(.020, s*LEG), .0215, .0230), (*leg(.066, s*LEG), .0232, .0232)], 2.2, 0)
        b.add([(s*.0560, *FRONT[1:], .0200, .0200), (s*.0900, *FRONT[1:], .0200, .0200)], 2.2, .012, (0, 1, 0))
        b.cut([(s*.045, *FRONT[1:], .0080, .0080), (s*.12, *FRONT[1:], .0080, .0080)], 2, .001, (0, 1, 0))
        skin = b.skin('Leg | foot', 'graphite', 1700)
        cap_bolt(FRONT, s, .0890, .0098, 'machined')
        for t in (.036, .056):
            q = leg(t, s*LEG); skin.bolt((q[0]+s*.004, q[1]-ACROSS_GAME[1]*-.05, q[2]+ACROSS_GAME[2]*.05), off((0, 0, 0), ACROSS_GAME), .0030, 'steel')
        # a shield down the front of each leg
        rows = []
        for k in range(15):
            t = lerp(.050, .236, k/14); wide = lerp(1.25, 1.02, k/14)*(1-.55*ease(.86, 1, k/14))
            c, e1, e2 = D(*leg(t, s*LEG)), X, -D(*ACROSS_GAME)
            ring_ = [(a, r) for r in (.0262, .0238) for a in [lerp(-wide, wide, (j if r > .025 else 12-j)/12) for j in range(13)]]
            rows.append([c+(e1*sin(a)+e2*cos(a))*r for a, r in ring_])
        loft('Leg | shield', rows, 'shell', sm=True)
    caliper((-.0500, .4420, -.7420), (0, .69, .72), 'Front brake')
    poly('Front brake | bracket', [D(-.058, y, z) for z, y in ((-.800, .398), (-.768, .392), (-.728, .430), (-.735, .446), (-.785, .432))], 'dark steel', .0010, D(-.0052, 0, 0))


# ---- wheel ----------------------------------------------------------------------------
def ring_at(r, a, x): return V((-x, r*cos(a), r*sin(a)))
def casing(x):
    """How far out the tyre is at x, under its blocks."""
    u = min(1, abs(x)/.0318); return .3310+.0290*sqrt(max(0, 1-u**2.5))


def wheel():
    n = 84
    prof = [(-.0172, .3130), (-.0205, .3165), (-.0268, .3215), (-.0305, .3290), (-.0316, .3355), (-.0300, .3430), (-.0255, .3512), (-.0185, .3566), (-.0095, .3592), (0, .3600)]
    prof = prof+[(-x, r) for x, r in reversed(prof[:-1])]
    turn('Tyre | casing', (0, 0, 0), -X, prof+[(.0150, .3100), (-.0150, .3100)], 'rubber', n)
    for s in SIDES:                         # the wall's own rings
        for r, x in ((.3250, .0289),): turn('Tyre | bead line', (0, 0, 0), -X, [(s*x-.0006, r-.0007), (s*x+s*.0007, r), (s*x-.0006, r+.0007)], 'rubber', n)
    blocks()
    # carbon rim: a shallow box, hooks to the tyre
    turn('Rim', (0, 0, 0), -X, [(-.0150, .3125), (-.0182, .3135), (-.0188, .3110), (-.0184, .3010), (-.0152, .2925), (-.0085, .2872), (.0085, .2872), (.0152, .2925), (.0184, .3010), (.0188, .3110), (.0182, .3135), (.0150, .3125), (.0145, .3040), (-.0145, .3040)], 'fibre', n)
    for s in SIDES:
        turn('Rim | flash', (0, 0, 0), -X, [(s*.01855, .3022), (s*.01895, .3024), (s*.01925, .3092), (s*.01890, .3094)], 'graphite', n)
        turn('Hub | flange', (s*.0262, 0, 0), -X*s, [(-.0030, .0200), (-.0030, .0278), (-.0018, .0290), (.0018, .0290), (.0030, .0278), (.0030, .0200)], 'machined', 48)
    turn('Hub | shell', (0, 0, 0), -X, [(-.0480, .0145), (-.0480, .0168), (-.0330, .0186), (-.0290, .0210), (-.0180, .0180), (0, .0158), (.0180, .0180), (.0290, .0210), (.0330, .0186), (.0480, .0168), (.0480, .0145)], 'ochre', 48)
    turn('Hub | axle', (0, 0, 0), -X, [(-.0545, .0070), (-.0545, .0108), (.0545, .0108), (.0545, .0070)], 'steel', 32)
    m = 28                                  # bladed spokes, crossed over three
    for k in range(m):
        s = 1 if k % 2 else -1; lead = 1 if (k//2) % 2 else -1
        a = tau*k/m; b = a+lead*tau*2.6/m
        p, q = ring_at(.0252, b, s*.0262+lead*.0022), ring_at(.2885, a, s*.0030)
        d = (q-p).normalized(); u = d.cross(X).normalized(); w = u.cross(d)
        rows = []
        for t, wide, thin in ((0, .0010, .0010), (.10, .0010, .0010), (.16, .0017, .0006), (.86, .0017, .0006), (.92, .0010, .0010), (1, .0010, .0010)):
            c = p.lerp(q, t); rows.append([c+u*(wide*cos(tau*j/6))+w*(thin*sin(tau*j/6)) for j in range(6)])
        loft('Spoke', rows, 'dark steel', sm=True)
        cyl('Spoke | nipple', q-d*.013, q+d*.002, .0021, 'ochre' if k % 7 == 0 else 'machined', 0, 6)
    cyl('Valve', ring_at(.288, tau*.5/m, 0), ring_at(.252, tau*.5/m, 0), .0028, 'machined', 0, 10); cyl('Valve | cap', ring_at(.262, tau*.5/m, 0), ring_at(.248, tau*.5/m, 0), .0036, 'ochre', .0005, 10)
    # the disc on the left, with its spider
    x = -.0500; holes = []
    for k in range(20):
        a = tau*k/20
        holes.append([(r*cos(b), r*sin(b)) for r, b in ((.0890, a-.030), (.0945, a+.020), (.0945, a+.055), (.0890, a+.005))])
        holes.append([(r*cos(b), r*sin(b)) for r, b in ((.0785, a+.110), (.0840, a+.160), (.0840, a+.200), (.0785, a+.150))])
    outer = [((.0995+.0012*cos(20*t))*cos(t), (.0995+.0012*cos(20*t))*sin(t)) for t in (tau*k/160 for k in range(160))]
    inner = [(.0725*cos(tau*k/60), .0725*sin(tau*k/60)) for k in range(60)]
    perforated('Disc', outer, [inner]+holes, lambda p, q: V((-x-.0010, p, q)), (.0020, 0, 0), 'steel', .0005)
    for k in range(6):
        a = tau*k/6
        loft('Disc | spider', [[V((-x+e, r*cos(a+g*w_/r+.30*(r-.02)/.06), r*sin(a+g*w_/r+.30*(r-.02)/.06))) for e, g in ((-.0017, -1), (.0017, -1), (.0017, 1), (-.0017, 1))] for r, w_ in ((.016, .0085), (.030, .0056), (.055, .0046), (.0740, .0075))], 'graphite', .0006)
        disc('Disc | rivet', ring_at(.0735, a+.285, x), X, .0036, .0048, 'machined', .0005, 14)
    turn('Disc | lock ring', (-x, 0, 0), X, [(-.0032, .0120), (-.0032, .0190), (.0052, .0190), (.0052, .0120)], 'machined', 40)


def blocks():
    """The tread: every block a piece of rubber with its own edges, a cut across the middle ones."""
    n = 56; pitch = tau/n; vs, fs = [], []
    def block(x, a, wide, long, high, lean=0., sipe=False, skew=0.):
        """x: how far out across; a: how far round; it stands square to the casing there."""
        e = .0012; dr = (casing(x+e)-casing(x-e))/(2*e); k = 1/sqrt(1+dr*dr); tx, tr, nx, nr = k, dr*k, -dr*k, k
        parts = [(-1, -.09), (.09, 1)] if sipe else [(-1, 1)]
        for lo, hi in parts:
            first = len(vs); mid = (lo+hi)/2
            for shrink_, h in ((1.08, -.0016), (.96, high*.86), (.82, high)):
                for u, w in ((-1, lo), (1, lo), (1, hi), (-1, hi)):
                    du = u*wide/2*shrink_; l = (mid+(w-mid)*(shrink_ if h > 0 else 1.04))*long/2+skew*u*wide/2
                    r = casing(x)+tr*du+nr*h; xx = x+tx*du+nx*h
                    vs.append(ring_at(r, a+(l+lean*h)/.366, xx))
            for j in range(2): fs.extend((first+j*4+i, first+j*4+(i+1) % 4, first+j*4+4+(i+1) % 4, first+j*4+4+i) for i in range(4))
            fs.append(tuple(first+8+i for i in range(4)))
    for k in range(n):
        a = k*pitch
        for s in SIDES:
            block(s*.0066, a, .0098, .0190, .0100, .18, True)
            block(s*.0171, a+.5*pitch, .0088, .0160, .0098, .12, False, s*.18)
            block(s*.0267, a+.10*pitch, .0098, .0165, .0098, 0, False)
            block(s*.0263, a+.60*pitch, .0082, .0150, .0092, 0, k % 2 == 0)
    ob = mesh('Tyre | blocks', vs, fs, 'tread', sm=False, fix=True)


def gear():
    """What only the rear wheel has: the gear on its right."""
    turn('Gear | body', (0, 0, 0), -X, [(.0350, .0180), (.0350, .0300), (.0500, .0300), (.0500, .0180)], 'machined', 48)


# ---- cranks, pedals, seat ----------------------------------------------------------------
def crank():
    """The right one, pointing ahead, about its spindle."""
    b = Body((.040, -.03, -.20), (.10, .03, .03), .0012, mirror=False)
    b.add([(.050, 0, 0, .0175, .0175), (.0640, 0, 0, .0175, .0175)], 2.2, 0, (0, 1, 0))
    b.add([(.0590, 0, -.002, .0068, .0150), (.0655, 0, -.050, .0062, .0135), (.0760, 0, -.115, .0060, .0120), (.0790, 0, -CRANK, .0062, .0130)], 3.2, .010)
    b.add([(.0720, 0, -CRANK, .0138, .0138), (.0852, 0, -CRANK, .0138, .0138)], 2.2, .006, (0, 1, 0))
    b.cut([(.0735, 0, -.038, .0045, .0050), (.0815, 0, -.085, .0052, .0062), (.0885, 0, -.130, .0045, .0046)], 2.6, .002)
    skin = b.skin('Crank | arm', 'graphite', 1900)
    cap_bolt((0, 0, 0), 1, .0645, .0112, 'machined'); cap_bolt((0, 0, -CRANK), 1, .0856, .0072)
    skin.plate('Crank | flash', (.12, 0, -.022), (-1, 0, 0), (0, 1, 0), rounded([(-.007, -.0040), (.006, -.0085), (.006, .0085), (-.007, .0040)], .002), 'ochre', lift=.0007, rim=.0006)
    skin.plate('Crank | boot', (.079, 0, -.24), (0, 0, 1), (0, 1, 0), rounded([(-.0095, -.0095), (.0095, -.0095), (.0095, .0095), (-.0095, .0095)], .005), 'rubber', lift=.0022, rim=.0010)


def pedal():
    """The right one, about the middle of its axle: a thin plate to stand on, with pins."""
    out = rounded([(-.050, -.048), (-.020, -.054), (.036, -.054), (.052, -.040), (.052, .040), (.036, .054), (-.020, .054), (-.050, .048)], .012)
    holes = [rounded([(-.036, s*.016), (.034, s*.016), (.038, s*.036), (.026, s*.043), (-.022, s*.043), (-.036, s*.037)], .006, 4) for s in SIDES]
    perforated('Pedal | plate', out, holes, lambda p, q: V((-p, q, -.0062)), (0, 0, .0124), 'graphite', .0016)
    tube('Pedal | axle', [(-.074, 0, 0), (-.052, 0, 0), (.040, 0, 0)], [.0078, .0074, .0068], 'machined', 20)
    lathe('Pedal | barrel', (-.052, 0, 0), (1, 0, 0), [(0, .0070), (0, .0092), (.006, .0098), (.090, .0088), (.098, .0076), (.098, 0)], 'graphite', 28)
    for u, v in [(-.043, -.044), (-.014, -.049), (.014, -.049), (.038, -.047), (.047, -.026), (.047, .026), (.038, .047), (.014, .049), (-.014, .049), (-.043, .044), (.047, 0), (-.045, .020), (-.045, -.020)]:
        for e in SIDES:
            cyl('Pedal | pin', V((-u, v, e*.0050)), V((-u, v, e*.0106)), .0020, 'steel', 0, 8); disc('Pedal | nut', V((-u, v, e*.0066)), Z*e, .0036, .0014, 'dark steel', 0, 6)


def seat():
    """The saddle on its post, about the middle of its top."""
    rows = []
    for k in range(25):
        v = k/24; z = lerp(-.128, .118, v)
        wide = lerp(.0165, .0215, ease(0, .25, v))+.050*ease(.36, .86, v)**1.15-.016*ease(.90, 1, v)
        if v < .06: wide *= sqrt(max(.10, 1-(1-v/.06)**2))
        if v > .95: wide *= lerp(1, .78, (v-.95)/.05)
        top = .0030*sin(pi*v)*-1+.0125*ease(.60, 1, v)-.0105*(1-ease(0, .10, v)); deep = lerp(.030, .040, ease(.2, .8, v))*(1-.45*ease(.9, 1, v))*(.6+.4*ease(0, .1, v))
        ring_ = []
        for j in range(26):
            a = tau*j/26; c, q = cos(a), sin(a)
            x = wide*math.copysign(abs(c)**.80, c); y = top-.004*(x/.07)**2*4-deep*.42+(deep*.42 if q > 0 else deep*.58)*math.copysign(abs(q)**.72, q)
            if q > .55 and v > .28: y -= .0055*math.exp(-(x/.0075)**2)*ease(.28, .5, v)          # the channel down it
            ring_.append(D(x, y, z))
        rows.append(ring_)
    loft('Saddle', rows, 'trim', sm=True)
    for s in SIDES:
        tube('Saddle | rail', [(s*.0165, -.0290, -.0880), (s*.0205, -.0480, -.0560), (s*.0220, -.0520, -.010), (s*.0220, -.0520, .034), (s*.0300, -.0440, .066), (s*.0420, -.0220, .0900)], .0036, 'steel', 12)
    words(Flat(D(0, .0125, .108)), 'IBEX', (0, .0125, .0985), (0, -1, 0), (1, 0, 0), .0085, 'print', 1.2)
    p = lambda t: (0, -.058+POST[1]*t, -.0270+POST[2]*t)
    b = Body((0, -.10, -.06), (.034, -.03, .05), .0011)
    b.add([(-.01, -.0560, .0085-.0260, .0118, .0118), (.0275, -.0560, .0085-.0260, .0118, .0118)], 2.6, 0, (0, 1, 0)); b.add([(*p(-.024), .0150, .0150), (*p(.004), .0150, .0150)], 2, .008)
    b.skin('Seat | head', 'machined', 1100)
    for z in (-.0300, -.0040): cyl('Seat | bolt', D(0, -.078, z), D(0, -.040, z), .0027, 'steel', 0, 10); disc('Seat | nut', D(0, -.0425, z), Z, .0056, .0040, 'dark steel', .0006, 20)
    for s in SIDES: box('Seat | jaw', D(s*.0220, -.0475, -.0170), (.0105, .040, .0060), 'dark steel', .0014)
    lathe('Seat | post', p(-.262), POST, [(0, .0100), (0, .0150), (.240, .0150), (.240, .0100)], 'rod', 40)


class Flat(Tube):
    def __init__(s, c): s.c = c
    def _cast(s, o, w): return V((o.x, o.y, s.c.z)), Z


# ---- shock, lever, engine --------------------------------------------------------------------
def shock():
    """Its body, from the eye on the frame along +z."""
    w = (0, 0, 1)
    turn('Shock | eye', (0, 0, 0), X, [(-.0120, .0070), (-.0120, .0112), (.0120, .0112), (.0120, .0070)], 'machined', 32)
    lathe('Shock | head', (0, 0, .008), w, [(0, .0110), (.004, .0165), (.012, .0205), (.024, .0215), (.026, .0205), (.026, .0140)], 'graphite', 40)
    lathe('Shock | collar', (0, 0, .034), w, [(-.0045, .0190), (-.0045, .0325), (-.0030, .0338), (.0020, .0338), (.0034, .0325), (.0034, .0190)], 'ochre', 48)
    for k in range(9): box('Shock | notch', D(.0333*cos(tau*k/9), .0333*sin(tau*k/9), .0332), (.0030, .0070, .0030), 'void', 0, Euler((0, tau*k/9, 0)))
    lathe('Shock | body', (0, 0, .028), w, [(0, .0185), (.098, .0185), (.100, .0170), (.100, .0066)], 'dark steel', 40)
    for k in range(9): lathe('Shock | thread', (0, 0, .043+.0052*k), w, [(-.0014, .0184), (0, .0192), (.0014, .0184)], 'dark steel', 32)
    # the bottle beside it, with its dials
    lathe('Shock | bottle', (0, .0400, .0060), w, [(0, .0100), (.0020, .0138), (.0060, .0150), (.0880, .0150), (.0920, .0138), (.0940, .0100), (.0940, 0), (0, 0)], 'graphite', 36); box('Shock | bridge', D(0, .0230, .0200), (.0180, .0170, .0260), 'graphite', .0030)
    lathe('Shock | band', (0, .0400, .0380), w, [(0, .0149), (0, .0154), (.0220, .0154), (.0220, .0149)], 'print', 36)
    for x, ma in ((-.0068, 'ice'), (.0068, 'ochre')): lathe('Shock | dial', (x, .0400, .0060), (0, 0, -1), [(-.002, .0058), (.0040, .0058), (.0050, .0048), (.0050, 0)], ma, 20)


def shock_rod():
    """The other end, from the eye on the arm along -z."""
    turn('Shock | eye', (0, 0, 0), X, [(-.0200, .0062), (-.0200, .0108), (.0200, .0108), (.0200, .0062)], 'machined', 32)
    lathe('Shock | clevis', (0, 0, -.006), (0, 0, -1), [(0, .0095), (.006, .0120), (.012, .0120), (.013, .0062)], 'graphite', 32)
    lathe('Shock | cup', (0, 0, -.019), (0, 0, -1), [(-.0020, .0100), (-.0020, .0310), (0, .0330), (.0030, .0330), (.0044, .0300), (.0044, .0062)], 'graphite', 48)
    lathe('Shock | rod', (0, 0, -.018), (0, 0, -1), [(0, .0062), (.110, .0062), (.110, 0)], 'rod', 24)
    lathe('Shock | stop', (0, 0, -.026), (0, 0, -1), [(0, .0062), (0, .0125), (.0040, .0145), (.0080, .0120), (.0120, .0145), (.0160, .0120), (.0200, .0110), (.0210, .0062)], 'rubber', 28)


COIL = REST-.0384-.0234
def coil():
    """One spring of length one along +z, to be drawn as long as there is room for."""
    turns, m, wire_ = 6.4, 26, .0043; rings = []; n = int(turns*m)
    for k in range(n+1):
        t = k/n; a = tau*turns*t
        # the last of each end lies flat
        flat_ = lambda q: q-.10*sin(tau*q)/tau*0
        z = lerp(.022, .978, ease(-.02, .10, t)*.06+.88*t+.06*ease(.90, 1.02, t)); c = V((-.0268*cos(a), z*COIL, .0268*sin(a))); o = V((-cos(a), 0, sin(a)))
        rings.append([c+o*(wire_*cos(tau*j/9))+Y*(wire_*sin(tau*j/9)) for j in range(9)])
    loft('Coil', rings, 'ochre', sm=True)


LEVER = (.2320, 1.0700, -.4930)
def lever():
    """The right blade, about its pin: two fingers' worth, out along the bar."""
    rows = []
    for k in range(17):
        v = k/16; x = lerp(0, .104, v); z = -.0085*sin(pi*min(1, v*1.15))+.0105*v*v*0-.006*ease(.86, 1, v)+.004*v; h = lerp(.0060, .0072, ease(.3, .8, v))*(1-.35*ease(.9, 1, v)); d = lerp(.0052, .0036, ease(0, .4, v))
        c = V((-x, z, .0015*sin(pi*v)))
        rows.append([c+Y*(d*math.copysign(abs(cos(a))**.7, cos(a)))+Z*(h*math.copysign(abs(sin(a))**.7, sin(a))) for a in (tau*j/12 for j in range(12))])
    loft('Lever | blade', rows, 'machined', sm=True)
    turn('Lever | hub', (0, 0, 0), Z, [(-.0062, 0), (-.0062, .0068), (.0062, .0068), (.0062, 0)], 'machined', 24)
    for k in range(3): box('Lever | slot', V((-.048-.0125*k, -.0088+.0010*k, .0010)), (.0070, .0100, .0036), 'void', .0008)


def engine():
    """A bell in a bearing that turns about x: at rest it blows straight back."""
    lathe('Engine | drum', (0, 0, 0), (1, 0, 0), [(-.0200, .0150), (-.0200, .0200), (-.0170, .0204), (-.0150, .0230), (.0130, .0230), (.0165, .0214), (.0180, .0180), (.0180, .0100), (.0160, .0090), (.0160, 0)], 'graphite', 48)
    for k in range(6): screw(D(.0181, .0140*cos(tau*k/6), .0140*sin(tau*k/6)), D(1, 0, 0), .0021, 'steel')
    w = (0, 0, 1)
    lathe('Engine | collar', (0, 0, .0150), w, [(0, .0150), (0, .0186), (.0030, .0196), (.0075, .0196), (.0095, .0182), (.0095, .0120)], 'dark steel', 48)
    lathe('Engine | bell', (0, 0, .0225), w, [(0, .0148), (.0040, .0136), (.0100, .0152), (.0220, .0190), (.0360, .0216), (.0385, .0218), (.0395, .0210), (.0385, .0202), (.0220, .0174), (.0100, .0134), (.0040, .0116), (0, .0116)], 'hot steel', 56)
    lathe('Engine | throat', (0, 0, .0215), w, [(0, 0), (0, .0118), (.0014, .0118), (.0014, 0)], 'plume', 32)
    for k in range(3): ring('Engine | hoop', D(0, 0, .0335+.0082*k), Y, .0168+.0016*k, .0008, 'dark steel', 44, 6)
    for k in range(12):
        a = tau*k/12; tube('Engine | rib', [(.0148*cos(a), .0148*sin(a), .0245), (.0152*cos(a), .0152*sin(a), .0300), (.0178*cos(a), .0178*sin(a), .0400)], .0009, 'dark steel', 6)
    tube('Engine | feed', [(-.010, .0215, .0040), (-.006, .0250, .0120), (0, .0220, .0190), (.004, .0190, .0215)], .0026, 'cable', 8)


# the leg it stands on: hung under the gearbox on a slanted pin, so that it goes from beside the wheel to out at the left in one swing
STAND, FOLDED, OUT = (-.046, .290, .046), V((0, .04, 1)).normalized(), V((-.50, -.82, .28)).normalized()
STAND_PIN = FOLDED.cross(OUT).normalized()
def stand():
    """What holds it: a shoe bolted up under the gearbox, and the two cheeks of the hinge."""
    p = tuple(STAND_PIN)
    loft('Stand | shoe', [[D(x, y, z) for x, z in rounded([(-.040+w, -.036+w), (.034-w, -.036+w), (.034-w, .020-w), (-.040+w, .026-w)], .008)] for w, y in ((.003, .0), (0, .003), (0, .0095), (.002, .0115))], 'graphite', .0008)
    for x, z in ((.022, -.026), (.022, .010), (-.026, -.027)): screw(D(x, .0005, z), D(0, -1, 0), .0034, 'steel')
    for e in SIDES: lathe('Stand | cheek', tuple(e*.0105*k for k in p), tuple(e*k for k in p), [(-.0022, 0), (-.0022, .0135), (.0006, .0142), (.0022, .0132), (.0024, .0070), (.0036, .0062), (.0036, 0)], 'machined', 36)
    lathe('Stand | pin', tuple(-.014*k for k in p), p, [(0, 0), (0, .0050), (.028, .0050), (.028, 0)], 'steel', 24)


def stand_leg():
    """Its upper half, along +z from the pin: folded, as it is carried."""
    q = V((0, 0, 1)).rotation_difference(FOLDED).inverted() @ STAND_PIN; p = tuple(q)
    lathe('Stand | eye', tuple(-.0076*k for k in p), p, [(0, .0052), (0, .0112), (.0014, .0124), (.0138, .0124), (.0152, .0112), (.0152, .0052)], 'graphite', 36)
    w = (0, 0, 1)
    lathe('Stand | tube', (0, 0, .006), w, [(0, .0060), (.004, .0088), (.014, .0098), (.208, .0098), (.2095, .0112), (.2115, .0116), (.2235, .0116), (.2255, .0108), (.2255, .0070)], 'shell', 36)
    lathe('Stand | band', (0, 0, .180), w, [(0, .0097), (0, .0103), (.0100, .0103), (.0100, .0097)], 'ochre', 36)
    lathe('Stand | seal', (0, 0, .2254), w, [(0, .0104), (.0016, .0098), (.0022, .0072)], 'rubber', 30)
    for k in range(3): box('Stand | slot', D(-.0100, 0, .050+.016*k), (.0016, .0034, .0100), 'void', .0006)


def stand_foot():
    """And its lower half, which comes out of it: told from the ground up, along -z."""
    w = (0, 0, 1)
    lathe('Stand | rod', (0, 0, -.256), w, [(0, 0), (0, .0062), (.0015, .0068), (.238, .0068), (.238, 0)], 'rod', 28)
    for k in range(7): lathe('Stand | mark', (0, 0, -.212+.022*k), w, [(-.0006, .0067), (0, .0070), (.0006, .0067)], 'dark steel', 24)
    lathe('Stand | ankle', (0, 0, -.022), w, [(-.004, .0068), (-.003, .0094), (.004, .0108), (.010, .0104), (.010, 0)], 'machined', 30)
    lathe('Stand | pad', (0, 0, -.014), w, [(0, 0), (-.001, .0110), (.000, .0190), (.0035, .0225), (.0080, .0228), (.0105, .0205), (.0120, .0150), (.0128, 0)], 'rubber', 40)
    lathe('Stand | rim', (0, 0, -.012), w, [(0, .0200), (.0006, .0232), (.0030, .0238), (.0036, .0226)], 'graphite', 40)


PARTS = [('frame', (0, 0, 0), frame), ('arm', PIVOT, arm), ('fork', STEER, fork), ('lower', FRONT, lower), ('wheel', (1.2, 0, 0), wheel), ('gear', (1.2, 0, .8), gear), ('crank', (1.8, 0, 0), crank), ('pedal', (2.2, 0, 0), pedal), ('seat', SADDLE, seat),
         ('shock', (2.6, 0, 0), shock), ('shock rod', (3.0, 0, 0), shock_rod), ('coil', (3.4, 0, 0), coil), ('lever', (3.8, 0, 0), lever), ('engine', (4.2, 0, 0), engine), ('stand', (4.6, 0, 0), stand), ('stand leg', (5.0, 0, 0), stand_leg), ('stand foot', (5.4, 0, 0), stand_foot)]
# (drawn about their own point, not where they are on the machine)
OWN = ('wheel', 'gear', 'crank', 'pedal', 'seat', 'shock', 'shock rod', 'coil', 'lever', 'engine', 'stand', 'stand leg', 'stand foot')


def paints():
    """Finishes the car's palette does not have."""
    for k, h, m, r in (('hot steel', '62564c', .95, .36), ('plume', '3c474f', 0, .7), ('cable', '4a4b4d', .7, .46), ('fibre', '1c2022', .1, .36), ('machined', 'b4b8b9', .9, .28), ('trim', '303132', 0, .7), ('LCD dark', '0d1417', 0, .3), ('white', 'dcf0f6', 0, .4), ('ice', '83d9f2', 0, .4), ('lowlight', '32505f', 0, .5)):
        mat(k, h, m, r, glow=2 if k in ('white', 'ice') else 0)


def build(only=None):
    for label, at, make in PARTS:
        if only and label not in only: continue
        with moving(label, D(*at)) as g:
            if label in OWN: make()
            else:                               # told where they are on the machine: set back by the place of their own point
                before = set(bpy.data.objects)
                make()
                for o in set(bpy.data.objects)-before:
                    if o.parent == g: o.location -= g.location
        print('built', label, flush=True)
    bpy.context.view_layer.update()


def assembled(out_=0, long=.256):
    """Every piece, and where it is with both wheels hanging: (part, frame). out_, long: how far its leg is let down, and how long that is."""
    T = Matrix.Translation; flip = Matrix.Diagonal((-1, 1, 1, 1)); at = lambda p: T(D(*p))
    way = D(*off(HORN, MOUNT)).normalized(); along = Y.rotation_difference(way).to_matrix().to_4x4()
    turn_ = lambda a: Matrix.Rotation(a, 4, 'X')
    out = [('frame', T((0, 0, 0))), ('arm', at(PIVOT)), ('fork', at(STEER)), ('lower', at(FRONT)), ('wheel', at(FRONT)), ('wheel', at(REAR) @ turn_(.4)), ('gear', at(REAR)), ('seat', at(SADDLE)),
           ('shock', at(MOUNT) @ along), ('shock rod', at(HORN) @ along), ('coil', at(MOUNT) @ along @ T((0, .0384, 0)))]
    out += [('crank', at(BB) @ flip), ('crank', at(BB) @ turn_(pi)), ('pedal', at((-PEDAL, BB[1], -CRANK)) @ flip), ('pedal', at((PEDAL, BB[1], CRANK)))]
    out += [('lever', at(LEVER)), ('lever', at((-LEVER[0], *LEVER[1:])) @ flip), ('engine', at(JET)), ('engine', at((-JET[0], *JET[1:])) @ flip)]
    # (D is half a turn about z and a change of axes: the same turn is told by what it does to the three axes)
    game = Matrix((D(1, 0, 0), D(0, 1, 0), D(0, 0, 1))).transposed(); q = Quaternion(STAND_PIN, out_*FOLDED.angle(OUT)) @ V((0, 0, 1)).rotation_difference(FOLDED); m = (game @ q.to_matrix() @ game.inverted()).to_4x4()
    out += [('stand', at(STAND)), ('stand leg', at(STAND) @ m), ('stand foot', at(STAND) @ m @ T(D(0, 0, long)))]
    return out


SHOTS = {
    'stand': ((-1.15, .42, .75), (-.05, .24, .10), 48, 1.5), 'stand low': ((-.75, .16, -.55), (-.06, .24, .08), 48, 1.5), 'folded': ((-.70, .34, .42), (-.05, .31, .13), 42, 1.5),
    'side': ((3.4, .75, -.15), (0, .62, -.17), 62, 1.6), 'left': ((-3.4, .85, -.15), (0, .62, -.17), 62, 1.6), 'hero': ((1.95, 1.15, -1.95), (0, .60, -.20), 50, 1.6), 'rear': ((1.35, 1.15, 1.75), (0, .62, .02), 50, 1.6),
    'mid': ((1.05, .82, -.02), (0, .62, -.05), 50, 1.5), 'head': ((.62, 1.28, -1.02), (0, .98, -.45), 55, 1.5), 'cockpit': ((.18, 1.62, .18), (0, 1.03, -.45), 40, 1.6), 'axle': ((-.75, .62, -1.25), (0, .47, -.80), 58, 1.5), 'engine': ((.62, .85, .85), (.03, .62, .30), 58, 1.5), 'tyre': ((.42, .60, -1.38), (0, .55, -1.05), 70, 1.5), 'shock': ((.55, .95, -.36), (0, .68, -.08), 58, 1.5), 'under': ((.75, .22, -.75), (0, .40, -.12), 55, 1.5), 'box': ((.62, .42, .22), (.03, .42, .10), 55, 1.5)}

if __name__ == '__main__' and '--' in sys.argv and Path(sys.argv[sys.argv.index('-P')+1]).name == 'bike.py':
    import palette
    palette.install()
    paints()
    args = sys.argv[sys.argv.index('--')+1:]
    opt = lambda k, d: args[args.index(k)+1] if k in args else d
    only = opt('--only', None)
    build(only.split(',') if only else None)
    parts = {}
    for o in list(SC.objects):
        if o.get('part'): parts.setdefault(o['part'], []).append(o)
    pivots = {o['pivot']: o.matrix_world.copy() for o in SC.objects if 'pivot' in o}
    dg = bpy.context.evaluated_depsgraph_get()
    count = {k: 0 for k in parts}
    for k, v in parts.items():
        for o in v:
            if o.type in ('MESH', 'CURVE', 'FONT'): me = o.evaluated_get(dg).to_mesh(); me.calc_loop_triangles(); count[k] += len(me.loop_triangles)
    print('triangles', count, 'drawn', sum(count.get(k, 0) for k, m in assembled()), flush=True)
    for k, m in assembled(*((1, .325) if '--stands' in args else ())):
        if k not in parts: continue
        inv = m @ pivots[k].inverted()
        for o in parts[k]:
            if o.type == 'EMPTY': continue
            c = o.copy(); SC.collection.objects.link(c); c.parent = None; c.matrix_world = inv @ o.matrix_world
    for v in parts.values():
        for o in v: o.hide_render = True
    import stage
    stage.SHOTS.update({k: (tuple(D(*a)), tuple(D(*b)), c, d) for k, (a, b, c, d) in SHOTS.items()})
    out = Path(opt('--out', str(ROOT/'test-results/ibex1/blend'))); out.mkdir(parents=True, exist_ok=True)
    stage.shoot([a for a in args if a in SHOTS], out, int(opt('--samples', 24)), int(opt('--width', 1100)))

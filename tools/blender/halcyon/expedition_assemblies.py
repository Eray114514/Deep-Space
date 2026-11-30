"""Hard surface assemblies in ship coordinates, in metres."""
import math

import bmesh
from mathutils import Vector

from . import prims
from .common import G, add_bevel, apply_modifiers
from .expedition_fitout import pitch
from .expedition_trim import print_plate


def casting(k, name, material, rings, radius=.008):
    """Closed ruled shell, with a rolled or machined edge on its hard corners."""
    bm = bmesh.new()
    rows = [[bm.verts.new(G(*p)) for p in ring] for ring in rings]
    bm.faces.new(rows[0])
    bm.faces.new(rows[-1])
    for first, last in zip(rows, rows[1:]):
        for i in range(len(first)):
            j = (i + 1) % len(first)
            bm.faces.new((first[i], first[j], last[j], last[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    obj = prims._finish(name, bm, k.col, k.M[material], smooth=False)
    if radius:
        add_bevel(obj, radius, 3)
        apply_modifiers(obj)
    k.parts.append(obj)
    return obj


def gauge_mount(k):
    """Two cast cheek plates carry a common shaft. Each foot bolts to the rack."""
    for side in (-1, 1):
        x = side * .69
        k.box('metalDark', (.26, .085, .59), (x, 1.091, -9.04), bevel=.017)
        for z in (-9.26, -8.83):
            for dx in (-.081, .081):
                k.bolt((x+dx, 1.135, z), (0,1,0), .024)
        # Y/Z section has a heel over the rear foot and a narrow bearing seat.
        outline = [(1.123,-9.30),(1.123,-8.78),(1.38,-8.84),(1.94,-8.83),
                   (2.086,-8.855),(2.151,-8.925),(2.132,-9.033),(2.060,-9.090),
                   (1.87,-9.112),(1.36,-9.210)]
        casting(k, 'trunnion-cheek', 'panelGrey',
                [[(x+dx,y,z) for y,z in outline] for dx in (-.065,.065)], .016)
        # Spigot, axial thrust washer, retaining plate and safety-wired end cap.
        axis = (side,0,0)
        origin = (side*.58,2.04,-8.95)
        k.rev('chrome', [(0,0),(.060,0),(.060,.187),(0,.187)], origin, axis, 48)
        k.rev('metalDark', [(.060,.033),(.101,.033),(.103,.054),(.089,.062),(.060,.062)], origin, axis, 40)
        k.rev('metal', [(.057,.173),(.106,.173),(.106,.186),(.092,.193),(.057,.193)], origin, axis, 48)
        k.rev('heat', [(0,.185),(.052,.185),(.056,.192),(.051,.204),(0,.204)], origin, axis, 40)
        for a in (-.82,1.28,3.38):
            k.bolt((side*.774,2.04+.077*math.cos(a),-8.95+.077*math.sin(a)),axis,.011)
        # A reinforced front face makes the bearing's load path readable head-on.
        k.box('metalDark',(.084,.35,.025),(x,1.68,-8.852),bevel=.010,rot=pitch(1))
        k.box('metal',(.031,.29,.021),(x,1.68,-8.831),bevel=.006)
    k.box('metalDark',(1.45,.16,.22),(0,1.38,-9.05),bevel=.022)
    k.box('panelDark',(1.16,.56,.30),(0,1.55,-9.16),bevel=.038)
    k.box('panelGrey',(1.09,.43,.037),(0,1.55,-8.994),bevel=.011)
    for x in (-.49,.49):
        for y in (1.40,1.70):
            k.bolt((x,y,-8.973),(0,0,1),.016)
    for i in range(16):
        k.box('rubber',(.023,.144,.012),(-.43+.034*i,1.55,-8.968),bevel=.006)
    k.box('cap',(.394,.124,.014),(.289,1.582,-8.969),bevel=.006)
    print_plate(k,(.289,1.582,-8.961),(1,0,0),(0,1,0),.378,.095,.003,.498,
                'equipment-plates.png','equipment-print')
    # Protected cable glands enter the enclosure directly behind the pivot.
    for x in (-.45,.45):
        k.rev('metal',[(.025,0),(.035,0),(.035,.025),(.022,.034)],(x,1.83,-9.13),(0,1,0),16)
        k.tube('rubber',[(x,1.845,-9.13),(x,1.89,-9.16),(x,1.97,-9.155),
                         (x,2.01,-9.12),(x,2.04,-9.07)],.018,16)


def glare_shield(k):
    """A continuous dashboard skin connects both sills to the windshield foot."""
    # Outer endpoints extend cleanly into the cockpit sidewall sills (no floating cut ends).
    stations = [(-2.60,1.50,-9.35,1.52,-11.58),(-1.75,1.82,-9.24,2.38,-11.58),
                (-.91,2.084,-9.57,2.47,-11.60),(0,2.103,-9.66,2.485,-11.60),
                (.91,2.084,-9.57,2.47,-11.60),(1.75,1.82,-9.24,2.38,-11.58),
                (2.60,1.50,-9.35,1.52,-11.58)]
    for idx, (left,right) in enumerate(zip(stations,stations[1:])):
        def section(st, inset=0):
            x, front, zf, back, zb = st
            return [(x,front-.24,zf-.032),(x,front-.075,zf+.014),(x,front-.015,zf+.006),
                    (x,front,zf-.045),(x,back-.022,zb+.085),(x,back-.046,zb),
                    (x,back-.19,zb),(x,front-.25,zf-.18)]
        casting(k,'coaming-structural-pan','panelDark',[section(left),section(right)],.009)
        rows=[]
        for this, other in ((left,right),(right,left)):
            t=.006 / abs(other[0]-this[0])
            x,h,z,b,zb = (a+(c-a)*t for a,c in zip(this,other))
            rows.append([(x,h-.073,z+.020),(x,h-.024,z+.024),(x,h+.009,z-.037),
                         (x,b-.012,zb+.091),(x,b-.019,zb+.112),(x,h-.007,z-.053)])
        casting(k,'padded-crash-roll','panelDark',rows,.008)
    # Cross-section of the glazing foot at the forward pressure ring.
    for side in (-1,1):
        cut=[(0,2.500),(1.624,2.477),(2.358,2.017),(2.64,1.488)]
        for (xa,ha),(xb,hb) in zip(cut,cut[1:]):
            sections=[]
            seals=[]
            for x,y in ((xa,ha),(xb,hb)):
                sections.append([(side*x,y+dy,-11.60+dz) for dy,dz in
                                 [(-.19,.21),(-.045,.22),(.006,.115),(.044,.040),
                                  (.050,-.025),(.014,-.051),(-.16,-.043)]])
                seals.append([(side*x,y+dy,-11.60+dz) for dy,dz in
                              [(.008,.118),(.046,.110),(.105,.092),(.141,.077),
                               (.139,.060),(.109,.039),(.059,-.008),(.038,-.027),
                               (.022,.025)]])
            casting(k,'windshield-sill-pressure-ring','panelDark',sections,.006)
            casting(k,'inner-glass-sealing-lip','rubber',seals,.003)
    for side in (-1,1):
        # Solid structural glazing bows anchored directly onto the outer hull pane seams
        # (j=1 and j=2 station lines) so no daylight slit can open between inner bow and outer clamp.
        for x,y,z,xe,ye,ze,xt,yt,zt in [(1.624,2.477,-11.60, 2.027,4.276,-8.50, 2.201,4.621,-6.60),
                                         (2.358,2.017,-11.60, 2.943,3.386,-8.50, 3.195,3.647,-6.60)]:
            start, dogleg, end = [Vector((side*a,b,c)) for a,b,c in [(x,y,z),(xe,ye,ze),(xt,yt,zt)]]
            def bow(p,w,h_in,h_out):
                # Profile seals cleanly against the exterior pane clamp so no daylight slit opens along the A/B-pillars.
                return [p+Vector((side*u,v,-.35*v)) for u,v in
                        [(-w*.52,-h_in),(-w*.38,-h_in*1.12),(w*.38,-h_in*1.12),(w*.52,-h_in),
                         (w*.44,h_out),(-w*.44,h_out)]]
            casting(k,'glazing-bow','trim',[bow(p,.132,.095,.022) for p in (start,dogleg,end)],.007)
            casting(k,'bolted-windscreen-foot','metalDark',
                    [bow(start+Vector((0,-.03,-.06)),.200,.12,.022),
                     bow(start.lerp(dogleg,.078),.150,.10,.020)],.009)
            for t in (.08,.36,.68,.94):
                p=start.lerp(dogleg,t)
                k.rev('metal',[(.012,0),(.013,.003),(.006,.005),(0,.003)],
                      p+Vector((0,-.085,.030)),(0,-.9,.44),16)
        # Longitudinal internal canopy header tucked cleanly inside the roof glazing line.
        k.box('panelDark',(.12,.12,1.88),(side*2.02,4.31,-7.55),rot=pitch(11),bevel=.012)
        # Overhead grab handle mounted cleanly inside the upper canopy bow.
        k.tube('metalDark',[(side*1.58,4.16,-8.38),(side*1.46,4.04,-8.34),
                            (side*1.18,4.04,-8.34),(side*1.06,4.16,-8.38)],.016,14)
        # The demister is a duct with an actual air slot between its two lips.
        x=side*.72
        z=-11.03
        h=2.103+(2.482-2.103)*((z+9.64)/(-11.60+9.64))
        r=pitch(11)
        center=Vector((x,h+.006,z))
        local=lambda dx,dy,dz:center+r@Vector((dx,dy,dz))
        k.box('rubber',(1.10,.020,.162),local(0,.004,0),rot=r,bevel=.011)
        for dz in (-.084,.084):
            k.box('metalDark',(1.13,.035,.021),local(0,.021,dz),rot=r,bevel=.005)
        for i in range(12):
            k.box('panelGrey',(.017,.045,.147),local(-.515+i*.093,.026,0),rot=r,bevel=.004)
        for dx in (-.56,.56):
            k.box('metalDark',(.045,.034,.188),local(dx,.019,0),rot=r,bevel=.004)
        k.label('LH   /   DEMIST' if side<0 else 'DEMIST   /   RH',.027,
                local(0,.006,.142),(1,0,0),(0,.19,-.982),'decalLight')
    # Compact overhead flight-systems bridge at z=-8.48 tucked inside the canopy glazing width.
    k.box('panelDark',(3.46,.11,.20),(0,4.18,-8.48),bevel=.012)
    k.box('metalDark',(1.26,.14,.42),(0,4.14,-8.36),rot=pitch(14),bevel=.016)
    k.box('panelGrey',(1.16,.03,.34),(0,4.07,-8.35),rot=pitch(14),bevel=.006)
    from . import cockpit as _ck
    for row_i, dz in enumerate((-.09,.02)):
        _ck.switch_row(k,(0,4.055,-8.35+dz),pitch(104),12,pitch=.048,lit=.35,seed=20+row_i)
    for sx in (-1,1):
        k.rev('metalDark',[(.034,0),(.036,.024),(.022,.024),(.022,0)],(sx*.48,4.07,-8.22),(0,-1,0),16)
        k.rev('lampWarm',[(.022,.010),(0,.012)],(sx*.48,4.07,-8.22),(0,-1,0),16)


def tailored_bedding(k):
    """Natural draped duvet with folded top cuff, tailored pillow and foot throw."""
    # Draped duvet mesh (high-resolution gentle folds replacing lumpy sausage pads).
    nx, nz = 22, 30
    x0, x1 = -3.02, -1.87
    z0, z1 = -.76, .76
    y_top = .608
    grid = []
    for iz in range(nz+1):
        v = iz / nz
        z = z0 + (z1 - z0) * v
        row = []
        for ix in range(nx+1):
            u = ix / nx
            x = x0 + (x1 - x0) * u
            # Soft edge drape over the aisle-side (u -> 1) and gentle natural cloth ripples.
            edge_u = min(u, 1.0 - u)
            edge_v = min(v, 1.0 - v)
            falloff = math.sin(min(1.0, edge_u / .12) * math.pi * .5) * math.sin(min(1.0, edge_v / .10) * math.pi * .5)
            ripple = (.014 * math.sin(u * 9.5 + v * 4.2) + .009 * math.cos(v * 14.0 - u * 5.0)
                      + .006 * math.sin((u + v) * 18.0))
            cuff = .028 * math.exp(-((v - .08) / .065) ** 2)
            # Slight drape down the aisle side edge of the mattress.
            aisle_drop = -.085 * max(0.0, (u - .90) / .10) ** 1.6
            y = y_top + .042 * falloff + ripple * falloff + cuff + aisle_drop
            row.append((x, y, z))
        grid.append(row)
    quads = [[grid[iz][ix], grid[iz][ix+1], grid[iz+1][ix+1], grid[iz+1][ix]]
             for iz in range(nz) for ix in range(nx)]
    duvet = k.quads('fabric', quads, away=(0, -4, 0), name='tailored-duvet')
    solid = duvet.modifiers.new('Duvet loft', 'SOLIDIFY')
    solid.thickness = .026
    apply_modifiers(duvet)
    for f in duvet.data.polygons:
        f.use_smooth = True
    # Crisp folded linen top sheet cuff peeking above the duvet near the pillow.
    k.box('linen',(1.13,.042,.24),(-2.45,.632,-.78),bevel=.018,seg=3)
    # Tailored ergonomic pillow with gentle head depression and soft piped corners.
    px, pz = 18, 12
    pgrid = []
    for iz in range(pz+1):
        v = iz / pz
        z = -1.32 + .44 * v
        row = []
        for ix in range(px+1):
            u = ix / px
            x = -2.86 + .82 * u
            dome = math.sin(u * math.pi) ** .65 * math.sin(v * math.pi) ** .65
            dimple = -.022 * math.exp(-((u - .5) / .24) ** 2 - ((v - .5) / .28) ** 2)
            y = .605 + .115 * dome + dimple
            row.append((x, y, z))
        pgrid.append(row)
    pquads = [[pgrid[iz][ix], pgrid[iz][ix+1], pgrid[iz+1][ix+1], pgrid[iz+1][ix]]
              for iz in range(pz) for ix in range(px)]
    pillow = k.quads('linen', pquads, away=(0, -4, -1.1), name='tailored-pillow')
    psolid = pillow.modifiers.new('Pillow loft', 'SOLIDIFY')
    psolid.thickness = .018
    apply_modifiers(pillow)
    for f in pillow.data.polygons:
        f.use_smooth = True


def berth_fittings(k):
    tailored_bedding(k)
    # Bedside privacy drape is gathered at its foot; smooth 28-row drape & woven tieback strap.
    x=-1.92
    for z in (-1.55,.05,1.38):
        k.box('metalDark',(.14,.11,.075),(x-.042,2.38,z),bevel=.008)
        k.bolt((x+.032,2.37,z),(1,0,0),.013)
    k.box('metalDark',(.050,.058,3.08),(x,2.33,-.10),bevel=.007)
    for dx in (-.018,.018):
        k.box('metal',(.010,.024,3.07),(x+dx,2.295,-.1),bevel=.003)
    rings=[]
    ny = 28
    for i in range(85):
        u=i/84
        z=.68+.78*u
        pleat = math.cos(math.tau*5.5*u) + .22*math.sin(math.tau*11*u)
        row=[]
        for iy in range(ny+1):
            t = iy / ny
            y = 2.255 - 1.44 * t
            gather = math.exp(-((y - 1.30) / .20) ** 2)
            # Soft pleated drape tapering smoothly into the fabric tieback at y=1.30.
            amp = .052 * (.45 + .55 * t) * (1.0 - .68 * gather)
            dx = amp * pleat - .045 * t * (1.0 - .5 * gather)
            dz = (1.0 - u) * .26 * gather + .018 * t * math.sin(u * 8.0)
            row.append((x + dx, y, z + dz))
        rings.append(row)
    quads=[[rings[i][j],rings[i+1][j],rings[i+1][j+1],rings[i][j+1]]
           for i in range(84) for j in range(ny)]
    curtain=k.quads('fabric',quads,toward=(0,1.4,1),name='pleated-berth-curtain')
    solid=curtain.modifiers.new('Woven thickness','SOLIDIFY')
    solid.thickness=.005
    apply_modifiers(curtain)
    for f in curtain.data.polygons:
        f.use_smooth = True
    for i in range(6):
        z=.68+.156*i
        k.box('metal',(.018,.085,.022),(x+.012,2.275,z),bevel=.004)
        k.rev('heat',[(0,0),(.014,0),(.015,.009),(0,.011)],(x+.030,2.24,z),(1,0,0),16)
    # Conforming slim woven tieback belt hugging the gathered curtain waist to a wall hook.
    belt_pts = [(-1.90,1.30,1.58),(-1.85,1.29,1.36),(-1.86,1.29,.94),
                (-1.94,1.29,.88),(-2.01,1.29,1.02),(-2.00,1.29,1.45),(-1.92,1.30,1.58)]
    belt_quads = []
    for a, b in zip(belt_pts, belt_pts[1:]):
        belt_quads.append([(a[0],a[1]-.016,a[2]),(b[0],b[1]-.016,b[2]),
                           (b[0],b[1]+.016,b[2]),(a[0],a[1]+.016,a[2])])
    strap = k.quads('fabricOrange', belt_quads, away=(-1.92,1.30,1.20), name='curtain-tieback')
    ssol = strap.modifiers.new('Belt thick', 'SOLIDIFY')
    ssol.thickness = .006
    apply_modifiers(strap)
    k.box('metalDark',(.08,.075,.035),(-1.91,1.30,1.585),bevel=.006)
    k.rev('metal',[(0,0),(.016,0),(.016,.024),(0,.024)],(-1.91,1.30,1.56),(0,0,-1),16)
    # Recessed plinth and removable side rail beneath the mattress seam.
    k.box('metalDark',(1.22,.094,2.24),(-2.45,.062,-.3),bevel=.020)
    k.box('metal',(1.235,.037,2.24),(-2.45,.39,-.30),bevel=.010)
    for z in (-1.86,1.59):
        for x in (-3.10,-1.99):
            k.box('trim',(.14,.12,.17),(x,.059,z),bevel=.012)
    for zz in (-.87,.30):
        k.bolt((-1.78,.244,zz-.35),(1,0,0),.012)
        k.bolt((-1.78,.244,zz+.35),(1,0,0),.012)
    # The free ends of both sandwich partitions terminate in a capped stile
    # and a kick plate. The aisle-side handhold is carried into that stile.
    for z,end,width in [(-1.92,-.80,2.43),(1.64,-1.69,1.57)]:
        center=end-width/2
        k.box('metalDark',(.084,2.16,.159),(end-.016,1.09,z),bevel=.012)
        k.box('equipment-enamel',(.065,2.074,.173),(end-.027,1.096,z),bevel=.009)
        k.box('metalDark',(width,.112,.17),(center,.072,z),bevel=.008)
        k.box('metal',(width,.029,.176),(center,.135,z),bevel=.005)
        k.box('panelGrey',(width,.060,.164),(center,2.155,z),bevel=.008)
    for y in (.91,1.40):
        k.box('metalDark',(.12,.071,.022),(-.871,y,-1.833),bevel=.006)
        k.bolt((-.899,y,-1.822),(0,0,1),.011)
    k.tube('metal',[(-.854,.91,-1.830),(-.854,.918,-1.773),(-.854,.950,-1.750),
                    (-.854,1.360,-1.750),(-.854,1.392,-1.773),(-.854,1.40,-1.830)],.018,20)
    # Wall pocket & bedside environmental mini-panel placed well clear of the centred atlas.
    k.box('panelDark',(.44,.30,.048),(-1.42,1.24,-1.810),bevel=.014)
    k.box('fabricOrange',(.28,.22,.028),(-1.43,1.27,-1.768),bevel=.007)
    k.box('cushion',(.42,.15,.048),(-1.42,1.17,-1.748),bevel=.012)
    k.label('FIELD NOTES',.022,(-1.42,1.18,-1.718),(1,0,0),(0,1,0),'decalLight')
    k.box('metalDark',(.34,.19,.036),(-1.42,1.62,-1.812),bevel=.008)
    k.box('panelDark',(.26,.11,.020),(-1.42,1.64,-1.792),bevel=.004)
    k.box('btnGreen',(.032,.018,.008),(-1.51,1.56,-1.790),bevel=.002)
    k.box('btnAmber',(.032,.018,.008),(-1.44,1.56,-1.790),bevel=.002)
    k.label('CLIMATE',.018,(-1.35,1.56,-1.790),(1,0,0),(0,1,0),'decalLight')


def work_desk_and_chair(k):
    """Fitted starboard survey desk with lock-in mug holder, articulated lamp,
    chart terminal and a multi-part shipboard task chair (replaces blocky seat)."""
    # Desktop (thin composite top with dark metal edge banding and rear cable riser).
    dx, dz = 2.38, .28
    k.box('Bamboo composite',(1.16,.048,2.26),(dx,.785,dz),bevel=.010,name='survey-desktop')
    k.box('metalDark',(1.19,.028,2.29),(dx,.752,dz),bevel=.006)
    k.box('panelDark',(.08,.12,2.24),(2.94,.84,dz),bevel=.008)
    # Three-drawer lockable pedestal at the aft end of the desk.
    k.box('panelDark',(.96,.74,.68),(2.42,.37,1.02),bevel=.014)
    k.box('metalDark',(.98,.07,.70),(2.42,.035,1.02),bevel=.008)
    for i, dy in enumerate((.18,.40,.61)):
        k.box('equipment-enamel',(.042,.19,.61),(1.93,dy,1.02),bevel=.009)
        k.box('metalDark',(.024,.034,.22),(1.902,dy+.03,1.02),bevel=.005)
        k.box('metal',(.018,.014,.16),(1.888,dy+.03,1.02),bevel=.003)
    # Twin structural metal frame legs at the forward end + crossbar footrest + modesty panel.
    for lx in (1.92,2.84):
        k.box('metalDark',(.065,.74,.075),(lx,.37,-.76),bevel=.008)
        k.box('metal',(.14,.026,.16),(lx,.014,-.76),bevel=.005)
        k.bolt((lx,.028,-.70),(0,1,0),.010)
    k.box('metalDark',(.96,.06,.06),(2.38,.71,-.76),bevel=.008)
    k.box('metalDark',(.045,.42,1.52),(2.86,.52,-.04),bevel=.008)
    k.tube('metal',[(2.10,.16,-.76),(2.10,.16,.70)],.018,16)
    # Tilted survey workstation tablet/monitor + compact keyboard deck.
    from .expedition_fitout import yaw
    stand_r = yaw(-90) @ pitch(-26)
    k.box('metalDark',(.18,.022,.22),(2.66,.82,.16),bevel=.006)
    k.box('metalDark',(.06,.19,.08),(2.70,.91,.16),rot=yaw(-90)@pitch(18),bevel=.006)
    k.box('panelDark',(.54,.33,.036),(2.62,1.04,.16),rot=stand_r,bevel=.008)
    k.box('equipment-enamel',(.48,.27,.014),(2.60,1.04,.16),rot=stand_r,bevel=.003)
    k.box('btnCyan' if 'btnCyan' in k.M else 'lampCyan',(.44,.012,.010),(2.58,.93,.16),rot=stand_r,bevel=.002)
    # Keyboard & stylus bay angled gently toward the chair.
    kb_r = yaw(-86) @ pitch(-6)
    k.box('panelDark',(.42,.024,.15),(2.26,.822,.18),rot=kb_r,bevel=.006)
    for row in range(3):
        k.box('panelGrey',(.38,.010,.028),(2.24+.035*(row-1),.836,.18),rot=kb_r,bevel=.003)
    # Locking gimbal cup holder with a real stainless insulated travel mug (zero fake steam).
    mx, mz = 2.16, .66
    k.rev('metalDark',[(.054,0),(.064,.005),(.064,.024),(.052,.030)],(mx,.809,mz),(0,1,0),28)
    for a in (0,120,240):
        ang = math.radians(a)
        k.box('metal',(.014,.052,.018),(mx+math.cos(ang)*.054,.842,mz+math.sin(ang)*.054),bevel=.003)
    k.rev('metal',[(0,0),(.040,0),(.044,.012),(.045,.118),(.041,.126),(0,.126)],(mx,.812,mz),(0,1,0),32)
    k.rev('rubber',[(.044,.025),(.048,.028),(.048,.092),(.044,.096)],(mx,.812,mz),(0,1,0),32)
    k.rev('panelDark',[(0,.122),(.044,.122),(.044,.140),(.036,.145),(0,.145)],(mx,.812,mz),(0,1,0),28)
    k.tube('metalDark',[(mx-.044,.905,mz),(mx-.072,.905,mz),(mx-.072,.845,mz),(mx-.044,.845,mz)],.008,12)
    # Bound field folio & specimen box on the forward half of the desk.
    k.box('fabric',(.38,.032,.29),(2.30,.826,-.38),rot=yaw(12),bevel=.008)
    k.box('linen',(.35,.010,.26),(2.30,.844,-.38),rot=yaw(12),bevel=.004)
    k.box('crateOrange',(.22,.10,.18),(2.68,.86,-.52),rot=yaw(-6),bevel=.010)
    k.box('metalDark',(.23,.022,.19),(2.68,.90,-.52),rot=yaw(-6),bevel=.004)
    # Articulated swing-arm desk lamp bolted to the forward outboard corner.
    k.rev('metalDark',[(0,0),(.068,0),(.068,.024),(.052,.032),(0,.032)],(2.74,.810,-.66),(0,1,0),24)
    k.tube('metal',[(2.74,.83,-.66),(2.80,1.06,-.66),(2.54,1.24,-.56)],.011,12)
    k.box('metalDark',(.040,.040,.040),(2.80,1.06,-.66),bevel=.006)
    k.box('panelDark',(.18,.045,.095),(2.50,1.245,-.55),rot=yaw(-18)@pitch(12),bevel=.010)
    k.box('lampWarm',(.14,.014,.068),(2.50,1.224,-.55),rot=yaw(-18)@pitch(12),bevel=.003)

    # Multi-part shipboard task chair rotated naturally toward the starboard desk.
    cx, cz = 1.50, .24
    cr = yaw(104)
    loc = lambda lx, ly, lz: Vector((cx, 0, cz)) + cr @ Vector((lx, ly, lz))
    # Heavy bolted floor-lock swivel base & foot-release pedal.
    k.rev('metalDark',[(0,0),(.31,0),(.31,.036),(.24,.062),(.12,.082),(0,.082)],(cx,.0,cz),(0,1,0),32)
    for a in range(6):
        ang = a * math.tau / 6
        k.bolt((cx+math.cos(ang)*.27,.038,cz+math.sin(ang)*.27),(0,1,0),.012)
    k.rev('chrome',[(0,0),(.044,0),(.044,.34),(0,.34)],(cx,.075,cz),(0,1,0),24)
    k.rev('metalDark',[(.046,0),(.062,.010),(.062,.15),(.046,.16)],(cx,.08,cz),(0,1,0),24)
    k.box('metalDark',(.28,.06,.30),loc(0,.40,0),rot=cr,bevel=.010)
    # Contoured seat pan shell + upholstered seat cushion + side bolsters.
    pan_r = cr @ pitch(4)
    k.box('panelDark',(.50,.045,.48),loc(0,.445,0),rot=pan_r,bevel=.014)
    k.box('fabric',(.46,.075,.45),loc(0,.488,-.01),rot=pan_r,bevel=.026,seg=3)
    # Tubular metal spine supporting lumbar pad, upper back pad and adjustable headrest.
    bk_r = cr @ pitch(11)
    for s in (-1,1):
        k.tube('metalDark',[loc(s*.16,.43,.21),loc(s*.16,.62,.27),
                            loc(s*.15,1.02,.35),loc(s*.11,1.16,.38)],.016,14)
        # Armrest brackets & soft top pads.
        k.tube('metalDark',[loc(s*.24,.44,.04),loc(s*.29,.48,.04),loc(s*.29,.66,.04)],.015,12)
        k.box('rubber',(.065,.036,.32),loc(s*.29,.675,-.01),rot=cr,bevel=.012)
    k.box('panelDark',(.44,.26,.038),loc(0,.68,.265),rot=bk_r,bevel=.012)
    k.box('fabric',(.42,.24,.065),loc(0,.68,.230),rot=bk_r,bevel=.022,seg=3)
    k.box('panelDark',(.46,.32,.038),loc(0,.98,.325),rot=bk_r,bevel=.012)
    k.box('fabric',(.44,.30,.065),loc(0,.98,.290),rot=bk_r,bevel=.022,seg=3)
    k.box('cushion',(.28,.16,.065),loc(0,1.21,.345),rot=bk_r,bevel=.022,seg=3)


def field_equipment(k):
    # Worktop port station: insulated transit sockets, sample identity tabs and
    # an inventory scale. The right fixture is a core scanner on a linear bed.
    for side in (-1,1):
        x=side*2.05
        for z in (6.32,8.27):
            for dx in (-.33,.33):
                k.box('metalDark',(.13,.12,.16),(x+dx,.075,z),bevel=.013)
        k.box('metalDark',(1.038,.047,2.49),(x,.895,7.3),bevel=.012)
        for z in (6.20,8.39):
            k.box('metal',(.98,.063,.047),(x,.995,z),bevel=.009)
    k.box('rubber',(.54,.026,1.60),(-2.06,1.021,7.225),bevel=.019)
    for i in range(4):
        z=6.69+i*.37
        k.label('S' + str(i+1).zfill(2),.031,(-1.800,1.039,z),(0,0,1),(-1,0,0),'decalLight')
    cx,cy,cz=2.10,1.322,7.27
    k.box('metalDark',(.77,.105,1.62),(cx,1.069,cz),bevel=.031)
    for dx in (-.285,.285):
        k.rev('metal',[(0,0),(.026,0),(.026,1.44),(0,1.44)],
              (cx+dx,1.145,cz-.72),(0,0,1),28)
    for dz in (-.53,.53):
        # Chamfered saddle with an open V seat and transverse hold-down.
        shape=[(-.33,1.105),(.33,1.105),(.31,1.29),(.20,1.405),
               (.15,1.405),(0,1.215),(-.15,1.405),(-.20,1.405),(-.31,1.29)]
        casting(k,'specimen-saddle','metal',
                [[(cx+x,y,cz+dz+o) for x,y in shape] for o in (-.056,.056)],.012)
    rings=[]
    for row in range(24):
        ring=[]
        for col in range(42):
            a=math.tau*col/42
            rad=.143+.005*math.sin(5*a+row*.28)+.002*math.cos(11*a-row*.43)
            ring.append((cx+rad*math.cos(a),cy+rad*math.sin(a),cz-.685+1.37*row/23))
        rings.append(ring)
    casting(k,'survey-core-sample','core-basalt',rings,0)
    for dz in (-.54,-.28,.28,.54):
        k.rev('metalDark',[(.139,0),(.161,.007),(.162,.036),(.141,.043)],
              (cx,cy,cz+dz-.02),(0,0,1),40)
    k.box('panelGrey',(.65,.13,.19),(cx,1.18,cz+.775),bevel=.021)
    for dx in (-.23,.23):
        k.bolt((cx+dx,1.18,cz+.876),(0,0,1),.019)
    # The scanner head rides an articulated U-gantry bridging the core on twin linear bearings.
    gx = cx
    gz = cz + .16
    for dx in (-.285,.285):
        k.box('metalDark',(.085,.095,.18),(gx+dx,1.16,gz),bevel=.012)
        k.box('panelGrey',(.065,.36,.12),(gx+dx,1.38,gz),bevel=.010)
    k.box('metalDark',(.68,.075,.14),(gx,1.56,gz),bevel=.012)
    k.box('accent',(.22,.11,.18),(gx,1.54,gz),bevel=.016)
    k.rev('metal',[(.028,0),(.036,0),(.036,.038),(.022,.048)],(gx,1.49,gz),(0,-1,0),24)
    k.box('lampCyan',(.024,.008,.024),(gx,1.465,gz),bevel=.002)
    k.box('btnGreen',(.022,.014,.014),(gx-.14,1.56,gz-.072),bevel=.003)
    k.box('btnAmber',(.022,.014,.014),(gx-.10,1.56,gz-.072),bevel=.003)
    k.rev('metalDark',[(0,0),(.034,0),(.036,.024),(.028,.030),(0,.030)],(gx-.34,1.16,gz),(-1,0,0),24)
    k.tube('rubber',[(gx+.30,1.38,gz+.06),(2.46,1.32,7.66),(2.46,1.16,7.84),
                     (2.44,1.14,8.02),(2.46,1.19,8.12),(2.555,1.21,8.12)],.019,16)
    k.box('panelDark',(.14,.48,.92),(2.66,1.32,8.02),bevel=.035)
    k.rev('metal',[(.031,0),(.042,0),(.042,.033),(.028,.04)],(2.598,1.21,8.12),(-1,0,0),20)
    k.rev('rubber',[(.024,0),(.034,.018),(.035,.077),(.026,.105)],
          (2.488,1.21,8.12),(1,0,0),28)
    print_plate(k,(2.588,1.424,8.025),(0,0,1),(0,1,0),.71,.177,.502,.997,
                'equipment-plates.png','equipment-print')
    for side in (-1,1):
        # A continuous backing closes the reveals between individual liner panels.
        k.box('trim',(.054,2.50,9.46),(side*2.815,1.26,10.14),bevel=.007)
        for h in (1.92,2.06):
            k.rev('metalDark',[(.038,0),(.057,0),(.057,.085),(.039,.10)],
                  (side*2.60,h,5.40),(0,0,1),24)
    # Transform the uninterrupted port liner into a replaceable filter bank.
    for z in (7.0,7.73):
        k.box('metalDark',(.14,.64,.64),(-2.62,1.61,z),bevel=.026)
        k.box('rubber',(.032,.54,.55),(-2.535,1.61,z),bevel=.012)
        for i in range(12):
            k.box('metal',(.042,.017,.494),(-2.519,1.39+i*.039,z),bevel=.004)
        for dz in (-.26,.26):
            k.box('panelGrey',(.048,.57,.040),(-2.505,1.61,z+dz),bevel=.007)
    # Feet, edge protectors and cargo rating plates explain how the rack is restrained.
    for zz in (9.28,11.40):
        for xx in (-2.60,-1.59):
            k.box('metal',(.16,.054,.18),(xx,.033,zz),bevel=.012)
    for xx in (-2.07,2.07):
        for i in range(2):
            zz=9.8+1.04*i
            s=1 if xx<0 else -1
            face=xx+s*.427
            for y in (.21,.41):
                k.box('metalDark',(.036,.028,.52),(face,y,zz),bevel=.007)
            k.box('panelGrey',(.028,.16,.24),(face+s*.018,.32,zz),bevel=.006)
            k.label('HX  '+str(i+1).zfill(2),.037,(face+s*.034,.32,zz),
                    (0,0,-s),(0,1,0),'decalLight')


def ramp_outer_face(k):
    slope=.145
    # The pressure leaf is extruded aft from its inner walking surface. Set
    # the roots just inside the weather skin so stampings actually emerge.
    z0=15.15+slope*.06+.096
    def skin(x,y,d=0):
        return Vector((x,y,z0+y*slope+d))
    normal=Vector((0,-slope,1)).normalized()
    up=Vector((0,1,slope)).normalized()
    orient=pitch(math.degrees(math.atan(slope)))
    def emboss(name,points,d1,d2,key):
        casting(k,name,key,[[skin(x,y,d) for x,y in points] for d in (d1,d2)],.012)
    for side in (-1,1):
        # The outer face is a pressed shear web, each diagonal terminates
        # at the weather seal around the leaf or at its centre stiffener.
        web=[(side*x,y) for x,y in [(.14,.27),(1.65,.27),(1.88,.47),(1.88,1.26),
                                     (1.66,1.36),(1.47,1.17),(.62,.72),(.14,.70)]]
        emboss('Cargo leaf tooling seam',web,.026,.058,'rubber')
        centroid=(side*1.05,.74)
        inset=[(centroid[0]+.955*(x-centroid[0]),centroid[1]+.91*(y-centroid[1])) for x,y in web]
        emboss('Lower shear web',inset,.057,.078,'metalDark')
        corners=[(side*x,y) for x,y in [(.16,2.12),(1.80,2.12),(1.92,2.33),
                                        (1.65,2.72),(.34,2.72),(.16,2.55)]]
        emboss('Upper stiffener rebate',corners,.018,.057,'rubber')
        emboss('Upper stiffener face',[(side+(.96*(x-side)),2.41+.90*(y-2.41)) for x,y in corners],
               .051,.077,'accent')
        # Clamping heads and operating slots face aft, accessible with the leaf shut.
        for x,y in ((.29,.40),(1.65,.43),(1.68,1.17),(.30,2.29),(1.65,2.38)):
            k.rev('metal',[(0,0),(.035,0),(.035,.006),(.025,.013),(0,.013)],
                  skin(side*x,y,.077),normal,24)
            k.box('rubber',(.029,.006,.004),skin(side*x,y,.092),rot=orient,bevel=.002)
        for x in (.32,1.50):
            k.box('metalDark',(.22,.14,.084),skin(side*x,.185,.043),rot=orient,bevel=.018)
        k.rev('metal',[(0,0),(.055,0),(.055,1.20),(0,1.20)],skin(side*.31,.17,.089),(side,0,0),32)
    # Split structural vertical box-beam stiffeners framing a clean recessed horizontal nameplate transom
    # (y=1.40..2.00 stays 100% clear so HALCYON VII & registry markings read crisply without clipping!).
    for s in (-1, 1):
        for y0, y1 in ((.28, 1.32), (2.06, 2.66)):
            ym, yh = (y0 + y1) * .5, y1 - y0
            k.box('metalDark', (.13, yh, .072), skin(s*.76, ym, .036), rot=orient, bevel=.010)
            k.box('panelGrey', (.072, yh-.08, .022), skin(s*.76, ym, .074), rot=orient, bevel=.005)
            k.bolt(skin(s*.76, y0+.09, .086), normal, .013)
            k.bolt(skin(s*.76, y1-.09, .086), normal, .013)
    # Slim horizontal structural transom framing bars above and below the HALCYON VII nameplate band.
    for hy in (1.36, 2.02):
        k.box('metalDark', (3.34, .048, .042), skin(0, hy, .046), rot=orient, bevel=.006)
        k.box('panelGrey', (3.18, .022, .018), skin(0, hy, .068), rot=orient, bevel=.003)
    # Recessed industrial micro-chevron warning threshold along the bottom ramp skirt.
    k.box('rubber', (3.72, .11, .035), skin(0, .14, .038), rot=orient, bevel=.006)
    for ci in range(16):
        cx_c = -1.65 + ci * .22
        k.box('paintYellow', (.085, .068, .014), skin(cx_c, .14, .060), rot=orient, bevel=.002)
    # Centerline lower twin structural latch beams & heavy rubber bumper pads (below the transom).
    for x in (-.095, .095):
        k.box('metalDark', (.058, .82, .064), skin(x, .86, .042), rot=orient, bevel=.008)
    for x in (-1.18, 1.18):
        k.box('rubber', (.44, .095, .082), skin(x, .085, .058), rot=orient, bevel=.012)
    # Externally accessible airlock release + illuminated status keypad bezel (human-scale cue!).
    pos=skin(-1.42,1.68,.050)
    k.box('metalDark',(.46,.34,.058),pos,rot=orient,bevel=.014)
    k.box('panelGrey',(.40,.28,.024),pos+normal*.022,rot=orient,bevel=.006)
    k.box('paintYellow',(.22,.038,.056),pos-Vector((.06,0,0))+up*.042+normal*.045,rot=orient,bevel=.008)
    # Illuminated status keypad & green pressurized indicator right beside the pull handle.
    k.box('panelDark',(.12,.14,.024),pos+Vector((.11,0,0))+up*.02+normal*.036,rot=orient,bevel=.004)
    k.box('btnGreen',(.032,.018,.010),pos+Vector((.11,0,0))+up*.068+normal*.050,rot=orient,bevel=.002)
    for kr in range(3):
        for kc in range(3):
            k.box('panelGrey',(.018,.018,.008),pos+Vector((.082+kc*.028,0,0))+up*(.032-kr*.026)+normal*.050,rot=orient,bevel=.001)
    k.label('MANUAL RELEASE',.024,pos-up*.078+normal*.040,(1,0,0),up,'decalLight')
    k.label('BAY 01  /  18.4T',.052,skin(1.24,2.44,.088),(1,0,0),up,'decalLight')
    k.label('PRESSURIZED',.044,skin(-1.24,2.44,.088),(1,0,0),up,'decalLight')


def pedestal_controls(k):
    for s in (-1,1):
        x=s*.95
        # A screwed cover plate bounds each control bank; its lips contain the
        # throttle and selector bases, leaving travel space on the centre side.
        z=-7.52
        k.box('metalDark',(.54,.044,.58),(x,1.842,z),bevel=.010)
        k.box('panelDark',(.50,.022,.54),(x,1.870,z),bevel=.007)
        for dx in (-.216,.216):
            for dz in (-.232,.232):
                k.bolt((x+dx,1.884,z+dz),(0,1,0),.011)
        # Padded wrist rest at the aft end of each console top.
        k.box('cushion',(.48,.038,.18),(x,1.862,-7.14),bevel=.014)
        if s>0:
            # Survey range selector dial with graduated index marks.
            k.rev('metal',[(.075,0),(.081,0),(.081,.017),(.063,.020)],(x+.04,1.884,z+.06),(0,1,0),48)
            k.rev('rubber',[(.058,.008),(.062,.015),(.062,.063),(.055,.073),(0,.073)],
                  (x+.04,1.884,z+.06),(0,1,0),40)
            k.box('decalLight',(.009,.003,.034),(x+.04,1.958,z+.030),bevel=.002)
            for n in range(11):
                a=math.radians(-120+n*24)
                dx,dz=math.sin(a)*.099,-math.cos(a)*.099
                k.rev('decalLight',[(0,0),(.005,0),(.005,.003),(0,.003)],
                      (x+.04+dx,1.884,z+.06+dz),(0,1,0),10)
            k.label('SURVEY RANGE',.020,(x+.04,1.884,z+.19),(1,0,0),(0,0,-1),'decalLight')
            # Landing gear lever with wheel-shaped knob and three green down-lock indicators.
            gx, gz = x - .14, z - .10
            k.box('metalDark',(.075,.038,.16),(gx,1.892,gz),bevel=.006)
            k.box('rubber',(.024,.012,.12),(gx,1.910,gz),bevel=.003)
            k.tube('metal',[(gx,1.90,gz),(gx,1.975,gz-.025)],.010,12)
            k.rev('metal',[(0,0),(.028,0),(.028,.024),(0,.024)],(gx-.012,1.982,gz-.028),(1,0,0),24)
            k.rev('rubber',[(.026,.004),(.032,.007),(.032,.017),(.026,.020)],(gx-.012,1.982,gz-.028),(1,0,0),24)
            for gi in range(3):
                k.box('btnGreen',(.016,.010,.016),(gx-.025+gi*.025,1.888,gz+.10),bevel=.002)
            k.label('GEAR',.018,(gx,1.884,gz+.135),(1,0,0),(0,0,-1),'decalLight')
            # Compact MFK numeric keypad inboard-forward.
            for r in range(3):
                for c_i in range(4):
                    k.box('panelGrey' if (r+c_i)%3 else 'btnWhite',(.026,.010,.024),
                          (x+.01+c_i*.036,1.885,z-.18+r*.034),bevel=.003)
        else:
            # Slotted mechanical throttle quadrant housing the twin throttle levers at (-.75, 1.86, -7.53).
            qx, qz = -.75, -7.53
            # Three parallel cheeks leave two clean longitudinal travel slots at qx +- .046.
            for bx, bw in ((qx-.102,.048),(qx,.046),(qx+.102,.048)):
                k.box('metalDark',(bw,.064,.38),(bx,1.902,qz),bevel=.008)
                k.box('panelGrey',(bw-.012,.012,.34),(bx,1.936,qz),bevel=.003)
            for sx in (-.046,.046):
                k.box('rubber',(.040,.018,.34),(qx+sx,1.884,qz),bevel=.004)
            # Detent gate ticks and friction tension wheel on the outboard quadrant cheek.
            for di in range(6):
                k.box('decalLight',(.014,.004,.006),(qx-.102,1.943,qz-.12+di*.048),bevel=.001)
            k.rev('metalDark',[(0,0),(.044,0),(.046,.024),(.038,.030),(0,.030)],(qx-.126,1.906,qz),(-1,0,0),28)
            k.rev('heat',[(0,.024),(.022,.024),(.022,.034),(0,.034)],(qx-.126,1.906,qz),(-1,0,0),20)
            k.label('THRUST',.019,(qx,1.884,qz+.22),(1,0,0),(0,0,-1),'decalLight')
            # Guarded power bus toggles & circuit breaker array outboard of the throttle quadrant.
            for dz,tag in ((-.10,'BUS A'),(.06,'BUS B')):
                bx = x - .11
                k.rev('metal',[(0,0),(.018,0),(.020,.012),(.012,.015)],(bx,1.883,z+dz),(0,1,0),18)
                k.tube('metal',[(bx,1.894,z+dz),(bx,1.948,z+dz-.012)],.007,12)
                k.tube('metalDark',[(bx-.028,1.88,z+dz+.034),(bx-.028,1.958,z+dz+.018),
                                    (bx-.028,1.958,z+dz-.032),(bx-.028,1.88,z+dz-.042)],.006,10)
                k.label(tag,.014,(bx,1.885,z+dz+.054),(1,0,0),(0,0,-1),'decalLight')
            for bi in range(4):
                k.rev('metalDark',[(0,0),(.013,0),(.013,.016),(0,.016)],(x-.11,1.884,z+.16+bi*.032),(0,1,0),12)
        # Toe kick terminates the pedestal in a bolted flange on the raised deck.
        k.box('trim',(.62,.082,1.61),(x,1.099,-7.91),bevel=.014)

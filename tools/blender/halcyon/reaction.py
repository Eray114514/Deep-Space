"""Fixed attitude and braking nozzles in the chine rails.

Loft coordinates are (beam, aft, height). A socket replaces a complete face
of its fairing. The throat, liner, split graphite ring and bell all share its
edge, so a grazing view can look into the duct from either side.
"""
from math import cos, sin, tau
from mathutils import Vector
from . import isobath as h

ROLL = 6                        # faces round each outboard corner


def build():
    anchors = {}
    steps = 40
    for side, label in ((1,'stbd'),(-1,'port')):
        def part(name, verts, faces, material, smooth=False):
            points = [(side*x,y,z) for x,y,z in verts]
            return h.mesh(name,points,faces if side==1 else [f[::-1] for f in faces],
                          material,smooth=smooth)

        def nozzle(name, panel, size, outward, skin):
            normal = Vector(outward).normalized()
            origin = sum(panel,Vector())/len(panel)
            # The cowl sweeps over the inboard edge of the upper aft rail.
            # Seat the whole thermal ring outboard of that overhang.
            if name=='up-aft':
                origin.x+=.125
            u = (panel[1]-panel[0]).normalized()
            v = normal.cross(u)
            assert (panel[-1]-panel[0]).dot(v)>0
            rim = origin+normal*size*.062
            anchors['rcs-'+name+'-'+label] = ((side*rim.x,rim.z,rim.y),size)
            # March once round the rectangular skin, then project each spoke
            # to a true circle. Keep the flange, hard stop and throat separate.
            samples=steps//len(panel)
            frame = [p.lerp(panel[(j+1)%len(panel)],i/samples)
                     for j,p in enumerate(panel) for i in range(samples)]
            dirs = [(p-origin).normalized() for p in frame]
            quads = [(i,(i+1)%steps,(i+1)%steps+steps,i+steps) for i in range(steps)]
            previous = frame
            for r,d,m in ((1.38,0,skin),(1.35,-.055,h.seal),(1.28,-.055,h.seal),
                          (1.24,.024,h.gunmetal),(1.12,.062,h.ti),(1.0,.062,h.tile),
                          (.95,-.017,h.alloy),(.77,-.44,h.tile),(.66,-.55,h.bronze),
                          (.56,-.63,h.gunmetal),(.47,-.79,h.carbon)):
                ring = [origin+(normal*d+q*r)*size for q in dirs]
                part('Reaction cup',previous+ring,quads,m,True)
                previous = ring
            part('Injector shadow',previous,[list(range(steps))],h.seal)
            for i in range(8):
                angle = tau*(i+.5)/8
                p = origin+(u*cos(angle)+v*sin(angle))*size*1.17
                end = [p+normal*size*d for d in (.048,.094)]
                part('Heat shield rivet',[q+(u*cos(a)+v*sin(a))*size*.042 for q in end
                     for a in [tau*j/6 for j in range(6)]],
                     [(i,(i+1)%6,(i+1)%6+6,i+6) for i in range(6)]+[tuple(range(6,12))],h.carbon)

        # A tapered shoulder returns into the existing knuckle at both ends.
        # Bay cross-section travels from inboard top to outboard top then down.
        def corners(q):
            y, x0, x1, z, half, bevel = q
            return [Vector((x,y,z+dz)) for x,dz in (
                (x0,half),(x1-bevel,half),(x1,half-bevel),(x1,-half+bevel),
                (x1-bevel,-half),(x0,-half))]

        def ring(q, round_=1.0, sink=0.0):
            """The bay's section with its two outboard corners rolled, and a parting
            groove along the lower one where the belly covering begins."""
            y, x0, x1, z, half, bevel = q
            x0, x1, half = x0+sink*.5, x1-sink, half-sink
            out = [(x0,half)]
            for top in (1,-1):
                roll = []
                for i in range(ROLL+1):
                    t = i/ROLL
                    a = t*tau/4
                    flat, arc = (bevel*t,bevel*t), (bevel*sin(a),bevel*(1-cos(a)))
                    dx, dz = (p+(q_-p)*round_ for p,q_ in zip(flat,arc))
                    roll.append((x1-bevel+dx,top*(half-dz)))
                if top<0:
                    roll.reverse()
                    lip, depth = .007*round_, .013*round_
                    x, h0 = roll[0]
                    roll = [(x,h0),(x-depth,h0-.001*round_),(x-depth,h0-lip-.001*round_),(x-lip*.06,h0-lip-.002*round_)]+roll[1:]
                out += roll
            return [Vector((x,y,z+dz)) for x,dz in out+[(x0,-half)]]

        def stations(rows, straight, joints):
            """Sections along the bay: fair curves between the keys, straight where a nozzle
            panel has to stay flat, and a pair of close-set rings at each joint."""
            slope = []
            for i in range(len(rows)):
                near = [j for j in (i-1,i) if 0<=j<len(rows)-1]
                rate = [[(b-a)/(rows[j+1][0]-rows[j][0]) for a,b in zip(rows[j],rows[j+1])] for j in near]
                flat = [r for j,r in zip(near,rate) if j in straight]
                if flat:
                    slope.append(flat[0])
                else:
                    slope.append([0 if r[0]*r[-1]<=0 else 2*r[0]*r[-1]/(r[0]+r[-1]) for r in zip(*rate)])
            def at(j, t):
                a, b, w = rows[j], rows[j+1], rows[j+1][0]-rows[j][0]
                if j in straight:
                    return [p+(q-p)*t for p,q in zip(a,b)]
                return [a[0]+w*t]+[(1+2*t)*(1-t)**2*p+t*(1-t)**2*w*m+t*t*(3-2*t)*q+t*t*(t-1)*w*n
                                   for p,q,m,n in zip(a[1:],b[1:],slope[j][1:],slope[j+1][1:])]
            out = []
            for j in range(len(rows)-1):
                w = rows[j+1][0]-rows[j][0]
                g = .016/w
                n = 1 if j in straight else max(2,round(w/.09))
                ts = [i/n for i in range(n)]
                sunk = set()
                if (j,0) in joints:
                    ts = [0,g*.12,g*.88,g]+[g+(1-g)*i/n for i in range(1,n)]
                    sunk = {1,2}
                if (j,1) in joints:
                    ts = ts+[1-g,1-g*.88,1-g*.12]
                    sunk |= {len(ts)-2,len(ts)-1}
                out += [(at(j,t),i in sunk,j) for i,t in enumerate(ts)]
            return out+[(rows[-1],False,len(rows)-1)]

        def run(rows, name, jet, vent, joints, lead=False):
            """Two fitted coverings, crown and belly, round the flat panels the nozzles stand in."""
            for j,ks in ((jet,(2,)),(vent,(0,4))):
                a, b = corners(rows[j]), corners(rows[j+1])
                for k in ks:
                    panel = [a[k],a[k+1],b[k+1],b[k]]
                    if k==2:
                        nozzle(name,panel,.16,(1,0,0),h.main)
                    else:
                        nozzle(('up-' if k==0 else 'down-')+name,panel,.12,(0,0,1 if k==0 else -1),h.main if k==0 else h.tile)
            line = stations(rows,{jet,vent},joints)
            rings = []
            for q,sunk,j in line:
                ease = min(1,max(0,(q[0]-rows[0][0])/.11)) if lead else 1
                rings.append(ring(q,ease,.013 if sunk else 0))
            n = len(rings[0])
            crown, side_, groove = 0, 1+ROLL, 2+ROLL       # k of the top face, the side face and the joint
            belly = n-2
            coats = {}
            for i,((_,s0,j),(_,s1,_)) in enumerate(zip(line,line[1:])):
                for k in range(n):
                    if (j==jet and k==side_) or (j==vent and k in (crown,belly)):
                        continue
                    m = (h.seal if s0 and s1 or groove<=k<groove+3 else h.carbon if k==n-1
                         else h.tile if k>=groove+3 else h.main)
                    k1 = (k+1)%n
                    coats.setdefault(m,[]).append((i*n+k,i*n+k1,(i+1)*n+k1,(i+1)*n+k))
            verts = [p for r in rings for p in r]
            for m,faces in coats.items():
                used = sorted({v for f in faces for v in f})
                index = {v:i for i,v in enumerate(used)}
                h._sharpen(part('Reaction fairing',[verts[v] for v in used],[tuple(index[v] for v in f) for f in faces],m,True),24)
            part('Fairing heel',rings[-1],[list(range(n))],h.tile)
            return rings[0]

        # Exhaust angles outboard past the prow. Cut the upstream bulkhead
        # normal to the exhaust rather than burying a circular bell in a wedge.
        fore = [(-11.59,4.54,5.68,-.085,.408,.157),
                (-11.48,4.61,5.70,-.085,.408,.157),
                (-10.89,4.87,5.70,-.085,.408,.157),
                (-10.17,5.12,5.87,-.085,.408,.143),
                (-9.88,5.16,5.91,-.046,.37,.132),
                (-9.28,5.20,5.95,-.036,.327,.122),
                (-8.41,5.46,5.90,-.068,.174,.070),
                (-8.10,5.52,5.76,-.080,.090,.045)]
        # Turn the lip inward and blend eight facets back to the six rails.
        center=Vector((5.075,-11.99,-.085))
        along=Vector((1,.24,0)).normalized()
        axis=Vector((.24,-1,0)).normalized()
        profile=[(-.414,.18),(-.172,.365),(.172,.365),(.414,.18),
                 (.414,-.18),(.172,-.365),(-.172,-.365),(-.414,-.18)]
        face=[center+along*x+Vector((0,0,z)) for x,z in profile]
        nozzle('brake',face[::-1],.233,axis,h.main)
        rear=[corners(fore[0])[i] for i in (0,0,1,2,3,4,5,5)]
        prev=face
        for t,flare,m in ((.09,.025,h.ti),(.17,.032,h.tile),(.26,.021,h.carbon),
                          (.41,.039,h.gunmetal),(1,0,h.main)):
            edge=[a.lerp(b,t)+(a-center).normalized()*flare for a,b in zip(face,rear)]
            faces=[(i,(i+1)%8,(i+1)%8+8,i+8) for i in range(8)]
            if t==1:
                for i in (0,6):
                    faces[i]=faces[i][:3]
            part('Braking cowl',prev+edge,faces,m)
            prev=edge
        run(fore,'fore',1,2,{(3,0)},lead=True)
        aft = [(12.20,8.16,8.50,.305,.060,.045),
               (12.48,8.18,8.71,.315,.134,.10),
               (13.65,8.29,9.10,.348,.337,.150),
               (14.56,8.58,9.31,.36,.408,.159),
               (15.38,8.49,9.31,.36,.408,.159),
               (16.03,8.32,9.31,.36,.408,.159),
               (16.43,8.03,9.02,.39,.311,.150),
               (16.86,8.01,8.55,.40,.154,.10),
               (17.06,8.00,8.24,.40,.060,.045)]
        entry = run(aft,'aft',4,3,{(2,1),(5,0)})
        part('Fairing entry',entry,[list(reversed(range(len(entry))))],h.tile)
    return anchors

"""Fixed attitude and braking nozzles in the chine rails.

Loft coordinates are (beam, aft, height). A socket replaces a complete face
of its fairing. The throat, liner, split graphite ring and bell all share its
edge, so a grazing view can look into the duct from either side.
"""
from math import cos, sin, tau
from mathutils import Vector
from . import isobath as h


def build():
    anchors = {}
    steps = 40
    for side, label in ((1,'stbd'),(-1,'port')):
        def part(name, verts, faces, material, smooth=False):
            points = [(side*x,y,z) for x,y,z in verts]
            return h.mesh(name,points,faces if side==1 else [f[::-1] for f in faces],
                          material,smooth=smooth)

        def nozzle(name, panel, size, outward):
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
            for r,d,m in ((1.38,0,h.graph),(1.35,-.055,h.seal),(1.28,-.055,h.seal),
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
        def rail(y, x0, x1, z, half, bevel):
            return [Vector((x,y,z+dz)) for x,dz in (
                (x0,half),(x1-bevel,half),(x1,half-bevel),(x1,-half+bevel),
                (x1-bevel,-half),(x0,-half))]

        def run(rows, name, jet, vent):
            for j,(a,b) in enumerate(zip(rows,rows[1:])):
                for k,material in enumerate((h.main,h.gunmetal,h.graph,h.tile,h.ablator,h.carbon)):
                    k1 = (k+1)%6
                    panel = [a[k],a[k1],b[k1],b[k]]
                    if j==jet and k==2:
                        nozzle(name,panel,.16,(1,0,0))
                    elif j==vent and k in (0,4):
                        nozzle(('up-' if k==0 else 'down-')+name,panel,.12,(0,0,1 if k==0 else -1))
                    else:
                        part('Chine return',panel,[(0,1,2,3)],material)
            part('Fairing heel',rows[-1],[list(range(6))],h.tile)

        # Exhaust angles outboard past the prow. Cut the upstream bulkhead
        # normal to the exhaust rather than burying a circular bell in a wedge.
        fore = [rail(-11.59,4.54,5.68,-.085,.408,.157),
                rail(-11.48,4.61,5.70,-.085,.408,.157),
                rail(-10.89,4.87,5.70,-.085,.408,.157),
                rail(-10.17,5.12,5.87,-.085,.408,.143),
                rail(-9.88,5.16,5.91,-.046,.37,.132),
                rail(-9.28,5.20,5.95,-.036,.327,.122),
                rail(-8.41,5.46,5.90,-.068,.174,.070)]
        # Turn the lip inward and blend eight facets back to the six rails.
        center=Vector((5.075,-11.99,-.085))
        along=Vector((1,.24,0)).normalized()
        axis=Vector((.24,-1,0)).normalized()
        profile=[(-.414,.18),(-.172,.365),(.172,.365),(.414,.18),
                 (.414,-.18),(.172,-.365),(-.172,-.365),(-.414,-.18)]
        face=[center+along*x+Vector((0,0,z)) for x,z in profile]
        nozzle('brake',face[::-1],.233,axis)
        rear=[fore[0][i] for i in (0,0,1,2,3,4,5,5)]
        prev=face
        for t,flare,m in ((.09,.025,h.ti),(.17,.032,h.tile),(.26,.021,h.carbon),
                          (.41,.039,h.gunmetal),(1,0,h.graph)):
            edge=[a.lerp(b,t)+(a-center).normalized()*flare for a,b in zip(face,rear)]
            faces=[(i,(i+1)%8,(i+1)%8+8,i+8) for i in range(8)]
            if t==1:
                for i in (0,6):
                    faces[i]=faces[i][:3]
            part('Braking cowl',prev+edge,faces,m)
            prev=edge
        run(fore,'fore',1,2)
        aft = [rail(12.48,8.18,8.71,.315,.134,.06),
               rail(13.65,8.29,9.10,.348,.337,.108),
               rail(14.56,8.58,9.31,.36,.408,.159),
               rail(15.38,8.49,9.31,.36,.408,.159),
               rail(16.03,8.32,9.31,.36,.408,.159),
               rail(16.43,8.03,8.94,.39,.311,.122),
               rail(16.82,8.01,8.44,.40,.154,.06)]
        part('Fairing entry',aft[0],[list(reversed(range(6)))],h.tile)
        run(aft,'aft',3,2)
    return anchors

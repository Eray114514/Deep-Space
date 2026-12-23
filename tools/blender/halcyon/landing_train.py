"""Folding trailing-link landing gear. Both stages and the doors keep the
deployed pivots used by the game. All three feet bear on the -2.260 m plane.
"""
from math import cos, sin, tau
from mathutils import Vector
from . import isobath as h


def spindle(name, a, b, profile, n=24):
    """Turned parts along an arbitrary axis, with separate flat shoulders.
    Profile distances are metres along the spindle, measured from a.
    """
    a = Vector(a)
    w = (Vector(b)-a).normalized()
    u = w.orthogonal().normalized()
    v = w.cross(u)
    ring = [u*cos(tau*i/n)+v*sin(tau*i/n) for i in range(n)]
    verts = [a+w*z+q*r for z,r,_ in profile for q in ring]
    faces = [tuple(reversed(range(n)))]
    mats = [profile[0][2]]
    for i,(_,_,m) in enumerate(profile[1:]):
        for j in range(n):
            l = n*i+j
            k = n*i+(j+1)%n
            faces.append((l,k,k+n,l+n))
            mats.append(m)
    faces.append(tuple(range(len(verts)-n,len(verts))))
    mats.append(profile[-1][2])
    ob = h.mesh(name,verts,faces,mats[0])
    palette = list(dict.fromkeys(mats))
    for m in palette[1:]:
        ob.data.materials.append(m)
    for f,m in zip(ob.data.polygons,mats):
        f.material_index = palette.index(m)
        if n>8 and abs(f.normal.dot(w))<.32:
            f.use_smooth = True
    return ob


def cylinder(name,a,b,r,m,n=24,r2=None):
    return spindle(name,a,b,[(0,r,m),((Vector(b)-Vector(a)).length,r2 or r,m)],n)


def clipped(w,l,cut):
    a,b=w/2,l/2
    return [(-a+cut,-b),(a-cut,-b),(a,-b+cut),(a,b-cut),
            (a-cut,b),(-a+cut,b),(-a,b-cut),(-a,-b+cut)]


def build(name,x,y):
    tag='gear-'+name
    nose=name=='nose'
    roof=-.81 if nose else -.63
    knee=(x,y-.78,-1.57)
    h.moving(tag,(x,y-.80,roof))
    for side in (-1,1):
        cx=x+side*.264
        spindle('Hydropneumatic strut',(cx,y-.78,-1.55),(cx,y-.78,0),
            [(0,.106,h.graph),(.056,.118,h.graph),(.079,.094,h.ti),
             (.252,.094,h.ti),(.252,.132,h.carbon),(.274,.143,h.carbon),
             (.308,.143,h.ti),(.308,.155,h.graph),(.362,.155,h.graph),
             (.381,.142,h.graph),(.406,.142,h.carbon),(.406,.149,h.graph),
             (.437,.149,h.graph),(.454,.158,h.graph),(.837,.169,h.graph),
             (.884,.178,h.ti),(1.15,.178,h.graph)],32)
        # A return hose leaves the gland tangentially and loops around the
        # inboard face. The service union is borne by the casting.
        h.line('Oleo hose',[(cx+side*dx,y-.78+dy,z) for dx,dy,z in [
            (.06,.11,-1.217),(.074,.181,-1.207),(.078,.209,-1.178),
            (.08,.212,-1.128),(.08,.188,-1.079),(.08,.179,-.74)]],.018,h.carbon)
        cylinder('Hydraulic fitting',(cx+side*.066,y-.68,-1.218),
                 (cx+side*.066,y-.621,-1.218),.035,h.ti,6)
    cylinder('Spreader',(x-.202,y-.78,-1.14),(x+.202,y-.78,-1.14),.069,h.graph)
    cylinder('Knee through pin',(x-.473,y-.78,-1.57),(x+.473,y-.78,-1.57),.114,h.ti)
    h.moving(tag+'-lower',knee)
    def link(side,name,coords,outer,depth,m,bev):
        h.skin(name,[(x+side*outer,y+dy,z) for dy,z in coords],m,(side,0,0),depth,bev)
    for side in (-1,1):
        # The flanges of the fork embrace the journal rather than passing
        # through a piston. A counterbore leaves the polished pin visible.
        link(side,'Trailing arm',[(-.906,-1.607),(-.797,-1.718),(-.26,-1.919),
            (-.109,-1.994),(.074,-1.994),(.084,-1.884),(-.07,-1.835),
            (-.334,-1.756),(-.694,-1.448),(-.838,-1.459)],.463,.127,h.graph,.031)
        link(side,'Arm lightening pocket',[(-.648,-1.637),(-.54,-1.728),(-.318,-1.849),
            (-.19,-1.87),(-.328,-1.799),(-.588,-1.598)],.465,.014,h.carbon,.005)
        for dy,z,r in ((-.78,-1.57,.156),(0,-1.928,.114)):
            spindle('Journal',(x+side*.321,y+dy,z),(x+side*.8,y+dy,z),
                [(0,r*.88,h.graph),(.025,r,h.graph),(.145,r,h.graph),
                 (.161,r*.90,h.ti),(.161,r*.61,h.carbon),(.167,r*.61,h.carbon),
                 (.172,r*.49,h.ti)],32)
            cylinder('Retainer',(x+side*.491,y+dy,z),(x+side*.506,y+dy,z),r*.32,h.graph,6)
        # The entire ledger is carried by the lower knuckle. No fictitious
        # brace attaches a rotating part directly to a fixed point on the skin.
        dx=x+side*.202
        # The oleo centres sit at ±264 mm. Keep the upper eyes between
        # their feet, with clearance for the knuckle throughout folding.
        a=Vector((x+side*.078,y-.78,-1.57))
        b=Vector((dx,y,-1.928))
        # The damper terminates at the axis of each bearing, not beyond
        # the foot pin. Small flared rod ends seat into the eye forgings.
        for pivot,r in ((a,.114),(b,.072)):
            spindle('Damper eye',pivot-Vector((.061,0,0)),pivot+Vector((.061,0,0)),[
                (0,r+.008,h.bronze),(.007,r+.008,h.bronze),(.012,r+.024,h.graph),
                (.018,r+.029,h.graph),(.104,r+.029,h.graph),(.110,r+.024,h.graph),
                (.115,r+.008,h.bronze),(.122,r+.008,h.bronze)],36)
        end=(b-a).length-.077
        spindle('Rebound damper',a,b,[(.115,.049,h.graph),(.163,.051,h.graph),
            (.182,.068,h.graph),(.194,.068,h.ti),(.199,.068,h.ti),(.204,.064,h.graph),
            (.473,.064,h.graph),(.48,.07,h.graph),(.501,.07,h.graph),
            (.501,.071,h.ti),(.516,.071,h.ti),(.52,.061,h.carbon),
            (.533,.061,h.carbon),(.536,.039,h.ti),(end-.079,.039,h.ti),
            (end-.074,.051,h.graph),(end-.056,.051,h.graph),(end-.05,.045,h.ti),
            (end-.04,.045,h.ti),(end-.026,.055,h.graph),(end,.055,h.graph)],32)
        # A grease port is accessible between the link and the leg.
        radial=Vector((0,.358,.78)).normalized()
        centre=b+radial*.095
        cylinder('Oil port seat',centre,centre+radial*.013,.023,h.ti,24)
        cylinder('Oil port cap',centre+radial*.012,centre+radial*.025,.016,h.graph,6)
    # Carry the through pin across the gap between each fork and shoe ear.
    spindle('Foot axle',(x-.55,y,-1.928),(x+.55,y,-1.928),
            [(0,.072,h.ti),(.410,.072,h.ti),(.410,.081,h.carbon),
             (.439,.081,h.ti),(.439,.06,h.ti),(.661,.06,h.graph),
             (.661,.081,h.ti),(.690,.081,h.ti),(.690,.072,h.ti),(1.10,.072,h.ti)],32)
    # A shallow forged shoe with a sloping nose, load-spreading gussets and
    # replaceable sole strips, all confined to the original retraction envelope.
    def shoe(name,width,length,height,thickness,cut,m):
        h.skin(name,[(x+dx,y+dy,height) for dx,dy in clipped(width,length,cut)],
               m,(0,0,1),thickness,.023)
    shoe('Skid wear sole',1.375,1.964,-2.181,.079,.208,h.carbon)
    shoe('Skid backing',1.422,2.025,-2.124,.077,.224,h.ti)
    shoe('Shoe casting',1.357,1.94,-2.071,.074,.204,h.graph)
    for side in (-1,1):
        link(side,'Trunnion cleat',[(-.74,-2.114),(-.687,-2.054),(-.273,-2.012),
            (-.111,-1.922),(.106,-1.922),(.277,-2.012),(.731,-2.052),(.81,-2.114)],
            .633,.118,h.graph,.018)
        # Two ears outside each fork capture the projecting ends of the pin.
        spindle('Foot bearing',(x+side*.499,y,-1.928),(x+side*.80,y,-1.928),
            [(0,.093,h.carbon),(.018,.093,h.carbon),(.018,.121,h.graph),(.122,.121,h.graph),
             (.137,.106,h.ti),(.137,.079,h.carbon),(.143,.079,h.carbon),
             (.143,.059,h.ti),(.151,.059,h.ti)],32)
        cylinder('Cotter hub',(x+side*.647,y,-1.928),(x+side*.668,y,-1.928),.036,h.graph,6)
        # Tapered ribs spread the load into the landing shoe.
        for fore in (-1,1):
            pad=[(x+side*dx,y+fore*dy,z) for dx,dy,z in [
                (.61,.131,-2.006),(.556,.177,-2.056),(.221,.736,-2.056),
                (.173,.689,-2.043),(.51,.107,-1.958)]]
            h.skin('Web stiffener',pad,h.graph,(0,0,1),.049,.011)
        for fore in (-1,1):
            a=Vector((x+side*.368,y+fore*.782,-2.074))
            spindle('Anchor washer',a,a+Vector((0,0,1)),
                    [(0,.081,h.carbon),(.016,.081,h.carbon),(.021,.071,h.ti),(.025,.065,h.ti)])
            cylinder('Sole keeper',a+Vector((0,0,.023)),a+Vector((0,0,.053)),.045,h.graph,6)
            cylinder('Bolt inset',a+Vector((0,0,.052)),a+Vector((0,0,.055)),.023,h.carbon,6)
        for dy in (-.68,.64):
            h.box('Edge insert',(x+side*.695,y+dy,-2.154),(.040,.171,.035),h.carbon,.008)
    for side,label in ((-1,'port'),(1,'stbd')):
        pivot=(x+side*.83,y-.12,-1.285 if nose else -1.135)
        h.moving(tag+'-door-'+label,pivot)
        cx,cy,cz=x+side*.414,pivot[1],pivot[2]
        def flap(name,w,l,cut,z,d,m,dy=0):
            h.skin(name,[(cx+dx,cy+dy+b,cz+z) for dx,b in clipped(w,l,cut)],
                   m,(0,0,-1),d,.014)
        # Flush with the skin in ventral.py. The pair closes a pointed opening,
        # and the joint between the two plates runs parallel to its ends.
        def leaf(name,u0,u1,fore,aft,z,d,m,bev=.011):
            ob = h.skin(name,[(x+side*u,cy+v-.355*u*(1 if v>0 else -1),cz+z)
                              for u,v in ((u0,fore),(u1,fore),(u1,aft),(u0,aft))],
                        m,(0,0,-1),d,bev)
            paint=ob.data.color_attributes.new('Color','FLOAT_COLOR','CORNER')
            for c in paint.data:
                c.color=(.47+.05*side,0,0,1)
        plate=h.ablator
        leaf('Door return',.02,.885,-1.76,1.76,-.018,.055,h.carbon)
        leaf('Door plate',.007,.905,-1.784,.71,-.063,.05,plate)
        leaf('Latch plate',.007,.905,.722,1.784,-.063,.05,plate)
        for dy,length in ((-.759,1.063),(.31,.889),(1.034,.423)):
            flap('Inside door gasket',.586,length,.053,.054,.03,h.carbon,dy)
            flap('Embossed door rib',.482,length-.097,.068,.059,.022,h.ablator,dy)
        # Quarter turns and one release flap, all level with the plate.
        for dy in (-1.2,-.61,-.02,.51,.93,1.21):
            for u in ((.09,.82) if abs(dy)<1.15 else (.09,)):
                cylinder('Door keeper',(x+side*u,cy+dy,cz-.06),(x+side*u,cy+dy,cz-.0645),.019,h.ti,10)
        flap('Door release',.21,.13,.035,-.0645,.012,h.gunmetal,1.07)
        for dy in (-1.02,.067,1.026):
            a=(pivot[0],cy+dy-.104,cz)
            cylinder('Door hinge',a,(a[0],a[1]+.208,cz),.049,h.graph)
            cylinder('Door pin',(a[0],a[1]-.014,cz),(a[0],a[1]+.222,cz),.037,h.ti)

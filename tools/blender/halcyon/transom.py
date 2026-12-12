"""Pressure-door returns and lateral cooler plenums, in Isobath axes."""
from mathutils import Vector
from . import isobath as h
from .landing_train import cylinder


def shoulder(toe, high, low, top):
    """Replace the entire triangular gusset by a formed duct.

    The vanes run across the short dimension and terminate inside the folded
    lining. Keep the two webs on either side of the common diagonal distinct.
    """
    normal = (high-toe).cross(low-toe).normalized()
    if normal.y < 0:
        normal.negate()

    def at(t,u,z):
        return toe.lerp(low.lerp(high,u),t)+normal*z

    def strip(first,last,m):
        points = first+last
        n = len(first)
        faces = [(i,(i+1)%n,n+(i+1)%n,n+i) for i in range(n)]
        if first[0] == first[-1]:
            faces[-1] = (n-1,n,2*n-1)
        if (high-toe).cross(low-toe).dot(normal)<0:
            faces = [f[::-1] for f in faces]
        h.mesh('Formed load web',points,faces,m)

    def lip(w,z):
        # A clipped triangular opening, with thick lands at the upper and
        # lower corners to carry the removable exchanger.
        return [at(t,u,z) for t,u in [
            (.245+w,.72-w),(.82-w,.891-w),(.92-w,.807-w),
            (.92-w,.196+w),(.82-w,.109+w),(.245+w,.28+w)]]

    boundary = [toe,toe.lerp(high,.82),high,low,toe.lerp(low,.82),toe]
    strip(boundary,lip(0,0),h.graph if top else h.tile)
    last = lip(0,0)
    for w,z,mat in [
            (.012,-.018,h.gunmetal),(.014,-.044,h.seal),(.029,-.045,h.seal),
            (.034,-.012,h.gunmetal),(.056,-.013,h.gunmetal),(.069,-.041,h.ti),
            (.069,-.216,h.carbon)]:
        edge = lip(w,z)
        strip(last,edge,mat)
        last=edge
    h.skin('Heat dump core',last,h.seal,normal,.022,.004)
    # Sockets and the inboard-facing return pipe are visible through the fins.
    for u,m in ((.37,h.ti),(.57,h.bronze)):
        cylinder('Plenum',at(.29,u,-.176),at(.877,u,-.176),.039,m,24)
    for t in ((.332,.482,.632,.782) if top else (.36,.548,.736)):
        cylinder('Pipe gland',at(t,.57,-.176),at(t+.021,.57,-.176),.052,h.gunmetal,20)
    for i in range(8 if top else 7):
        t = .348+i*(.064 if top else .075)
        reach = min(.329,.189+.40*(t-.32),.262+1.6*(.82-t))
        p,q=.5-reach,.5+reach
        # The vanes lean toward the engine inlet, with folded leading edges.
        # Split the path into two banks interrupted by a diagonal tie web.
        slope = .038 if top else -.029
        h.skin('Exchanger vane',[at(t-slope,p,-.09),at(t+slope,q,-.09),
               at(t+slope+.048,q,-.155),at(t-slope+.048,p,-.155)],h.gunmetal,
               normal,.015,.006)
        cylinder('Rolled vane',at(t-slope,p,-.089),at(t+slope,q,-.089),
                 .012,h.ti if top else h.gunmetal,16)
    bank = .59 if top else .39
    c = .47 if top else .575
    h.skin('Vane tie',[at(.255,c-.049,-.034),at(.892,bank-.033,-.034),
           at(.892,bank+.033,-.034),at(.255,c+.049,-.034)],h.graph,normal,.068,.013)
    cylinder('Tie return',at(.313,c,-.033),at(.848,bank,-.033),.009,h.gunmetal,14)
    for t,u in ((.81,.94),(.81,.06),(.17,.5)):
        cylinder('Gusset socket',at(t,u,-.003),at(t,u,.006),.034,h.seal,24)
        cylinder('Gusset screw',at(t,u,.005),at(t,u,.011),.020,h.ti,6)


def sill(side, head, fold):
    """One recessed transverse torque tube with bearing blocks on the frames.
    Follow the existing keel fold exactly at both ends and leave the ramp's
    rotating toe clear, including the first 30 cm below the hinge line.
    """
    def pos(x,t,depth=0):
        return head(x).lerp(fold(x),t)+Vector((0,depth,0))

    def wall(a,b,t0,t1,z0,z1,m):
        h.skin('Sill extrusion',[pos(a,t0,z0),pos(b,t0,z0),
               pos(b,t1,z1),pos(a,t1,z1)],m,(0,1,-1),.033,.008)

    for a,b in ((0,2.18),(2.18,2.73)):
        for t0,t1,z0,z1,m in [(0,.106,0,.009,h.graph),(.106,.195,.009,-.038,h.ti),
                (.195,.272,-.038,-.271,h.gunmetal),(.272,.71,-.271,-.271,h.seal),
                (.71,.811,-.271,-.032,h.carbon),(.811,.898,-.032,.008,h.graph),
                (.898,1,.008,0,h.tile)]:
            wall(a,b,t0,t1,z0,z1,m)

    def shaft(a,b,r,m):
        cylinder('Door transmission',(side*a,14.881,-.512),(side*b,14.881,-.512),r,m,32)
    shaft(0,2.582,.139,h.gunmetal)
    for a,b,r,m in [(0,.166,.163,h.carbon),(.163,.221,.173,h.ti),(.238,.67,.149,h.graph),
                      (.697,.754,.16,h.bronze),(.78,.939,.157,h.carbon),
                      (1.25,1.35,.17,h.ti),(1.36,1.94,.165,h.graph),
                      (1.96,2.11,.178,h.gunmetal),(2.25,2.53,.168,h.ti)]:
        shaft(a,b,r,m)
    for a in (1.082,2.316):
        cylinder('Bearing race',(side*(a-.169),14.881,-.512),(side*(a+.169),14.881,-.512),
              .205,h.carbon,32)
        def bracket(x,z):
            return Vector((side*(a+x),15.086+.33*(z+.513),z))
        profile=[(-.159,-.256),(.159,-.256),(.122,-.437),(.122,-.610),
                 (.18,-.827),(-.18,-.827),(-.122,-.610),(-.122,-.437)]
        h.skin('Forged yoke',[bracket(x,z) for x,z in profile],h.gunmetal,(0,1,-.33),.143,.022)
        for z in (-.351,-.721):
            c=bracket(0,z)
            n=Vector((0,1,-.33)).normalized()
            cylinder('Keeper socket',c-n*.002,c+n*.013,.057,h.seal,24)
            cylinder('Keeper bolt',c+n*.012,c+n*.034,.037,h.ti,6)
    # Terminate the shaft in the fixed engine cheek and roll the inboard lip.
    wall(2.496,2.728,.142,.863,.015,.015,h.ablator)
    cylinder('Drip lip',pos(0,.847,.008),pos(2.42,.847,.008),.022,h.ti,20)

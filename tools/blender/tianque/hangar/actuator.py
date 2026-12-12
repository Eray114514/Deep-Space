"""Portal lock hydraulics and the articulated outriggers on either side."""
from fittings import *

def journal(f,x,y,z,r,depth,studs=6):
    # The shoulders are machined into a seat, with an exposed retaining
    # ring on the spindle. A hex cap screw holds each separate guard.
    rounded(f,x,y,z,2.52*r,2.32*r,depth,IRON,.61*r,.074*r,4)
    profile=[(1,-.03,S),(1,.13,S),(.966,.18,EDGE),(.924,.189,T),(.817,.195,IRON),
             (.799,.158,B),(.721,.155,B),(.693,.191,OIL),(.64,.224,A),(.638,.246,STEEL),
             (.617,.279,EDGE),(.478,.284,T),(.414,.272,D),(.371,.293,CHROME),(.36,.34,STEEL)]
    lathe(f,x,y,[(a*r,z+d*r,c) for a,d,c in profile],36)
    lathe(f,x,y,[(r*.242,z+.339*r),(.229*r,z+.364*r,IRON),(.147*r,z+.369*r,B)],6)
    for i in range(studs):
        t=tau*(i+.5)/studs
        lathe(f,x+.882*r*cos(t),y+.882*r*sin(t),
              [(.071*r,z+.171*r),(.065*r,z+.225*r,CHROME),(.038*r,z+.232*r,OIL)],6)

def ram(f,s):
    # The two anchors bridge a load-bearing return, clear of the header
    # sign and the yellow impact guard. The eye housings carry the force
    # into the stationary post and into the transverse sealing beam.
    x0,y0=6.522*s,5.63
    x1,y1=5.452*s,7.144
    z=2.675
    rounded(f,x0,5.588,2.512,.774,.867,.94,S,.103,.036,4)
    rounded(f,x1,7.337,2.462,.858,.73,1.31,T,.074,.024,4)
    for x,y in ((x0,y0),(x1,y1)):
        journal(f,x,y,3.015,.247,.594)
    # Turn the complete cylinder about the pin-to-pin axis, in one sweep.
    axis=f.u*(x1-x0)+f.v*(y1-y0)
    l=axis.length
    g=Plane(f.p(x0,y0,z),f.n,axis.normalized().cross(f.n))
    lathe(g,0,0,[(.127,.128),(.127,.252,IRON),(.15,.303,STEEL),(.202,.355,T),
          (.21,.367,EDGE),(.22,.401,S),(.22,.527,IRON),(.191,.55,D),
          (.19,.6,EDGE),(.182,.608,A),(.182,.934,T),(.193,.961,MUSTARD),
          (.193,1.026,MUSTARD),(.177,1.046,IRON),(.201,1.064,D),(.21,1.085,EDGE),
          (.211,1.164,STEEL),(.199,1.192,EDGE),(.141,1.193,IRON),(.126,1.201,B),
          (.103,1.205,SEAL),(.103,l-.342,CHROME),(.141,l-.33,EDGE),(.14,l-.246,IRON),
          (.122,l-.231,EDGE),(.122,l-.153,T)],36)
    for r in (-1,1):
        for t in (-1,1):
            g.link((r*.129,t*.129,.434),(r*.129,t*.129,1.127),.024,STEEL,12)
    # Two short supply tubes terminate in compression unions on the barrel.
    # Both follow the cylinder rather than drooping over the clear passage.
    for i,(d,c) in enumerate(((.412,STEEL),(.831,BRONZE))):
        x=.078 if i else -.066
        cable(g,[(x,s*.078,d),(x,s*.259,d),(x,s*.274,d-.033),(x,s*.274,.213),
                 (x,s*.339,.068),(x,s*.433,.031),(-.172,s*.493,.026),
                 (-.679,s*.521,.03)],.022,c,12)
        g.link((x,s*.153,d),(x,s*.24,d),.085,IRON,12)
        g.link((x,s*.201,d),(x,s*.223,d),.092,EDGE,12)
    rounded(f,6.871*s,5.944,2.577,.36,.414,1.097,IRON,.058,.019)
    for t in (-1,1):
        thread(f,6.866*s,5.944+t*.129,2.578,.051)

def outrigger(f,s):
    # Each box-section stay is continuously socketed, with a web and two
    # return flanges seated on shim packs under the gallery and in the sill.
    x0,y0=s*6.817,2.893
    x1,y1=s*8.64,6.502
    g=Plane(f.p(x0,y0,0),f.u*(x1-x0)+f.v*(y1-y0),f.v)
    length=g.u.length
    v=g.u.normalized()
    u=v.cross(f.n)
    g=Plane(f.p(x0,y0,0),u,v)
    h=length*.5
    rounded(g,0,h,3.753,.318,length-.14,.918,S,.084,.024)
    rounded(g,0,h,3.806,.249,length-.28,.095,IRON,.061,.014)
    rounded(g,0,h,3.812,.141,length-.653,.044,D,.063,.008)
    for t in (-1,1):
        rounded(g,t*.154,h,3.841,.047,length-.24,1.08,STEEL,.016,.006,3)
    for a in (.464,length-.464):
        rounded(g,0,a,3.867,.412,.176,1.196,IRON,.039,.015,3)
        for t in (-1,1):thread(g,t*.114,a,3.863,.047)
    # The joints sit astride the ends. Their backing pads extend into the
    # actual load-bearing jamb and lintel rather than ending in free space.
    for x,y,depth in ((x0,y0,2.52),(x1,y1,1.863)):
        rounded(f,x,y,3.467,.912,.843,depth,S,.095,.03)
        rounded(f,x,y,3.727,.766,.674,1.081,D,.081,.017)
        journal(f,x,y,3.94,.253,.718,8)
        for t in (-1,1):
            thread(f,x+t*.33,y-.356,3.472,.064)

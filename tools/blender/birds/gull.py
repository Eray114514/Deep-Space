"""Larus argentatus, breeding adult. Low angular forehead, long gonys, pale mantle."""
from math import sin, pi
import numpy as np
from plumage import V, Y, Z, ball, union, WHITE
from anatomy import eyes, jaws, legs, wings, rectrices

PEARL = V((162,171,182))
SNOW = V((215,214,209))
ORBIT = (.0414,.155,.184)


def field(x,y,z):
    keel = ball(x,y+.008+.111*z,z-.001,.085,.081,.177)
    rump = ball(x,y-.010+.14*z,z+.094,.067,.052,.134)
    breast = ball(x,y-.026,z-.094,.072,.081,.083)
    body = union(union(keel,rump,.039),breast,.052)
    neck = ball(x,y-.091,z-.138-.18*(y-.094),.049,.092,.057)
    skull = ball(x,y-.154+2.10*(z-.166)**2,z-.164,.044,.039,.056)
    cheek = ball(x,y-.138,z-.172,.037,.023,.042)
    brow = ball(x,y-.16+.32*(z-.197),z-.197,.034,.020,.028)
    head = union(union(skull,cheek,.012),brow,.009)
    socket = ball(abs(x)-.046,y-.155,z-.184,.0084,.0081,.0113)
    return union(union(body,neck,.042),head,.023)+np.maximum(-socket,0)*.62


def pigment(p,n):
    border = p.y-.017-max(0,p.z+.022)**2*4.85
    return SNOW.lerp(PEARL,min(1,max(0, .54+border*69)) if p.z>-.181 and p.y<.103 else 0)


def tract(s,p,n,col):
    if p.y>.116:
        if p.z>.208 and p.y<.178 or ((p.z-.184)/.0096)**2+((p.y-.155)/.0071)**2<1:
            return
        s.contour(p,n,-Z-.38*Y,.008,.0034,.00079,col)
    else:
        s.contour(p,n,-Z-Y*max(0,(p.z-.056)*13),.029,.0095,.00184,col)


def bill(v, sign):
    flare = max(0,1-((v-.78)/.23)**2)
    width = (.0161-.0102*v+.00113*flare)*max(.045,1-v**9)**.53
    line = -.0065*v+.0024*flare-.0062*v**11
    tall = .021-.014*v+.0024*flare if sign>0 else .010-.0051*v+.0031*flare
    return width,line,tall*max(.018,1-v**13)**.5


def amber(v,sign,x,h):
    if sign<0 and .59<v<.88 and h>.07:
        return (199,56,19)
    return (225,152+44*v,39+48*v)


def model(s):
    s.mantle(field,(-.119,-.12,-.26),(.119,.23,.269),.00265,[400,3210,19100],pigment,tract)
    eyes(s,ORBIT,.0057,(202,178,103),(205,113,35),.107,.23)
    jaws(s,(.142,.196),.088,bill,amber,(.41,.4,.0042))
    legs(s,0,(196,132,119),SNOW,web=1)
    rectrices(s,lambda u:WHITE,.269,.076,.019,.012)
    # Long swept hand, grey inner primaries, black outer fingers with mirrors.
    primary = [(.374,-.132),(.419,-.13),(.468,-.112),(.514,-.10),(.562,-.084),
               (.612,-.065),(.658,-.039),(.691,-.010),(.72,.023),(.733,.057)]
    def arm(t):
        return .037+.436*t,.097-.035*sin(t*5.4)+.007*t,.14-.054*t
    def paint(row,j,t):
        if row==11 and j>=4:
            return (42,43,47)
        if row in (10,11):
            return (156,163,173)
        return PEARL if row<15 else (156,168,181)
    def hand(t):
        return .038+.294*t,-.116-.035*sin(t*2.82)
    wings(s,arm,primary,15,PEARL,paint,hand,.087,.228,.341,.27,mirrors=True)

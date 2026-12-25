"""Cyanistes caeruleus. Broad inflated flank tracts, short conical bill and narrow tail."""
import numpy as np
from plumage import V, Y, Z, ball, union
from anatomy import eyes, jaws, legs, wings, rectrices

COBALT = V((63,97,145))
OLIVE = V((125,132,73))
BUTTER = V((209,183,71))
MASK = V((27,32,41))


def field(x,y,z):
    chest = ball(x,y-.009-.32*z,z-.009,.104,.112,.156)
    mantle = ball(x,y-.032-.43*z,z+.073,.080,.073,.131)
    nape = ball(x,y-.122,z-.068,.077,.081,.075)
    skull = ball(x,y-.151+.74*(z-.131)**2,z-.134,.075,.072,.081)
    cheek = ball(abs(x)-.038,y-.127,z-.14,.047,.061,.079)
    orbit = ball(abs(x)-.079,y-.156,z-.165,.016,.018,.021)
    head = union(union(nape,skull,.024),cheek,.021)
    return union(union(chest,mantle,.044),head,.043)+np.maximum(-orbit,0)*.62


def pigment(p,n):
    if p.y>.08 and p.z>-.013:
        return V((211,211,198))
    return OLIVE if p.y>.005+.67*p.z else BUTTER


def tract(s,p,n,col):
    if p.z>.136 and p.y>.13 and p.y<.184:
        return
    cap = p.y>.08 and p.z>-.013
    s.contour(p,n,-Z-.79*Y if p.z>.044 else -Z-.31*Y,
              .023 if cap else .048,.007 if cap else .011,.0021 if cap else .0074,col)


def model(s):
    s.mantle(field,(-.14,-.17,-.262),(.14,.274,.261),.003,[390,2700,17200],pigment,tract)
    eyes(s,(.071,.156,.165),.0133,(41,31,24),(41,43,44),.085,.37)
    jaws(s,(.145,.193),.077,lambda t,b:(.025*(1-.98*t),-.007*t,(.022 if b>0 else .015)*(1-.98*t)),
         lambda v,b,x,h:(49,49,49) if b>0 else (73,67,61),(.27,.44,.0046),.0014)
    legs(s,-.025,(85,89,95),BUTTER,claw=1.42,scale=1.13)
    rectrices(s,lambda t:COBALT,.426,.069,-.104,-.013)
    primary = [(.37,-.154),(.422,-.155),(.465,-.145),(.51,-.123),(.54,-.093),
               (.568,-.061),(.588,-.022),(.593,.018),(.559,.062),(.509,.086)]
    def arm(t):
        return .055+.322*t,.104-.029*np.sin(t*5.7),.161-.095*t
    def paint(row,j,t):
        return COBALT if row>=12 else (59,78,99)
    wings(s,arm,primary,11,COBALT,paint,lambda t:(.055+.285*t,-.178+.035*(1-t)**2),
          .115,.253,.316,.31,deep=True)

"""Hirundo rustica. Compact head and deeply forked tail with filamentary outer rectrices."""
import numpy as np
from plumage import V, Y, Z, ball, union, WHITE
from anatomy import eyes, jaws, legs, wings

NAVY = V((32,43,61))
BUFF = V((225,213,185))
RUSSET = V((147,70,43))


def field(x,y,z):
    pectoral = ball(x,y+.005+.08*z,z-.039,.082,.083,.127)
    flank = ball(x,y-.009+.018*z,z+.061,.059,.054,.143)
    nape = ball(x,y-.052,z-.109,.063,.071,.072)
    skull = ball(x,y-.081+1.79*(z-.141)**2,z-.142,.063,.056,.073)
    socket = ball(abs(x)-.065,y-.09,z-.17,.014,.015,.018)
    return union(union(pectoral,flank,.051),union(nape,skull,.024),.038)+np.maximum(-socket,0)*.62


def pigment(p,n):
    if p.z>.127 and p.y>.016 and p.y<.116:
        return RUSSET
    return NAVY if p.y>-.005 or p.z>.123 and p.y>-.039 else BUFF


def tract(s,p,n,col):
    if p.z>.143 and p.y>.067:
        return
    s.contour(p,n,-Z-.44*Y,.025,.007,.0022,col)


def model(s):
    s.mantle(field,(-.114,-.106,-.237),(.114,.162,.26),.0027,[351,2510,16000],pigment,tract)
    eyes(s,(.058,.09,.17),.0123,(33,28,21),(32,30,27),.03,.34)
    jaws(s,(.075,.18),.065,lambda t,b:(.037*(1-.985*t),-.007*t-.006*t**6,
         (.016 if b>0 else .009)*(1-.98*t)),lambda v,b,x,h:(39,35,34),(.45,.29,.0036))
    legs(s,-.018,(69,59,48),BUFF,claw=.66,scale=.65)
    for side in (-1,1):
        for i in range(6):
            a = (i+.5)/6
            tip = V((side*(a*.142+.008),-.007-.026*a,-.329-.294*a**5))
            s.vane(V((side*a*.035,.009,-.101)),tip,V((-.004*side,.001,0)),
                   .033,.0021,NAVY,8,i,taper=.29 if i==5 else .18)
    primary = [(.36,-.111),(.397,-.111),(.443,-.111),(.49,-.116),(.537,-.125),
               (.578,-.093),(.628,-.094),(.673,-.085),(.711,-.095),(.752,-.111)]
    def arm(t):
        return .046+.387*t,.109-.031*np.sin(t*5.2)-.081*t**4,.145-.076*t
    def paint(row,j,t):
        return NAVY if row>=12 else (59,52,54)
    wings(s,arm,primary,12,NAVY,paint,lambda t:(.042+.289*t,-.159+.047*t),
          .079,.22,.337,.31,swept=True)

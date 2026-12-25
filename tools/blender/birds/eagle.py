"""Aquila chrysaetos. The supraorbital shelf shields recessed, forward-facing eyes."""
import numpy as np
from math import sin, pi
from plumage import V, Y, Z, ball, union
from anatomy import eyes, jaws, legs, wings, rectrices

OCHRE = V((104,66,34))
SEPIA = V((69,45,33))
WALNUT = V((68,49,39))


def field(x,y,z):
    # A deep sternum under a wide pectoral girdle, muscular thighs and a
    # flattened crown. The cere is below the bony overhang of the brow.
    muscle = ball(x,y+.008+.135*z,z-.016,.099,.094,.17)
    shoulder = ball(abs(x)-.076,y-.036,z-.023,.05,.043,.095)
    thigh = ball(abs(x)-.041,y+.053,z+.066,.056,.055,.095)
    body = union(union(muscle,shoulder,.036),thigh,.028)
    back = ball(x,y-.019+.038*z,z+.092,.078,.051,.133)
    nape = ball(x,y-.066,z-.123-.44*(y-.066),.064,.074,.074)
    corpus = union(union(body,back,.034),nape,.044)
    skull = ball(x,y-.092,z-.173,.048,.046,.054)
    skull = np.maximum(skull,y-.135+.052*(z-.166)+2.7*x*x)
    brow = ball(abs(x)-.033,y-.112+.23*(z-.194),z-.197,.015,.0065,.028)
    throat = ball(x,y-.069,z-.162,.042,.032,.054)
    head = union(union(skull,brow,.006),throat,.018)
    socket = ball(abs(x)-.047,y-.101,z-.203,.011,.010,.014)
    return union(corpus,head,.016)+np.maximum(-socket,0)*.77


def pigment(p,n):
    gold = min(1,max(0,(p.y-.047)*14))*min(1,max(0,(.204-p.z)*23))*min(1,max(0,(p.z-.042)*22))
    return SEPIA.lerp(OCHRE,gold)


def tract(s,p,n,col):
    if p.y>.072 and p.z>.184:
        return
    hackle = p.y>.055 and p.z>.084
    length = .047 if hackle else .038
    s.contour(p,n,-Z-.55*Y,length,.0095 if hackle else .013,.0039 if hackle else .0027,
              col*s.rng.uniform(.78,1.14))


def hook(v, sign):
    # Narrow maxillary hook drops beyond the lower jaw.
    t = max(0,(v-.68)/.32)
    width = (.020-.013*v)*max(.017,1-v**6)**.66
    return width,-.003*v-.024*t**1.8,(.019 if sign>0 else .009)*max(.006,1-v**4)**.63


def keratin(v,sign,x,h):
    u = min(1,max(0,(v-.48+.12*h)*4.5))
    return V((217,158,42)).lerp(V((48,47,51)),u)


def model(s):
    s.mantle(field,(-.16,-.143,-.26),(.16,.18,.28),.00275,[470,3790,21400],pigment,tract)
    eyes(s,(.0428,.102,.203),.0072,(138,84,38),(91,65,41),.22,.55)
    jaws(s,(.084,.19),.083,hook,keratin,(.235,.58,.0037))
    legs(s,-.028,(209,146,50),WALNUT,claw=1.38,scale=1.37)
    rectrices(s,lambda t:(67,54,49),.379,.148,.029,.026,6)
    primary = [(.39,-.159),(.435,-.17),(.485,-.171),(.546,-.158),(.607,-.136),
               (.648,-.098),(.695,-.049),(.742,.003),(.735,.073),(.686,.141)]
    def arm(t):
        return .055+.415*t,.107-.033*sin(t*5.25)+.005*t,.164-.073*t
    def paint(row,j,t):
        if row==11:
            return (59,50,46)
        if row==10:
            return (84,73,66)
        return WALNUT.lerp(SEPIA,t*.66)
    def hand(t):
        return .059+.295*t,-.135-.045*sin(t*2.35)
    wings(s,arm,primary,18,SEPIA,paint,hand,.119,.265,.321,.28,fingers=True)

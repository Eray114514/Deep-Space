"""Anas platyrhynchos drake. Long depressed sternum and bilaterally flared spatulate bill."""
from math import sin, cos, pi
import numpy as np
from plumage import V, Y, Z, ball, union, WHITE
from anatomy import eyes, jaws, legs, wings, rectrices

PEWTER = V((173,170,161))
GREEN = V((29,77,59))
SADDLE = V((132,114,92))
BREAST = V((120,67,48))
VELVET = V((37,36,39))


def field(x,y,z):
    body = ball(x,y+.008+.027*z,z+.011,.100,.071,.207)
    back = ball(x,y-.023+.11*z,z+.105,.086,.055,.139)
    breast = ball(x,y-.009,z-.118,.084,.077,.087)
    corpus = union(union(body,breast,.052),back,.04)
    neck = ball(x,y-.107,z-.127-.22*(y-.094),.038,.096,.040)
    skull = ball(x,y-.160+1.3*(z-.157)**2,z-.155,.048,.050,.057)
    jowl = ball(x,y-.142,z-.173,.044,.033,.049)
    crown = ball(x,y-.183+.31*(z-.185),z-.172,.032,.024,.044)
    head = union(union(skull,jowl,.008),crown,.008)
    socket = ball(abs(x)-.049,y-.166,z-.177,.01,.011,.012)
    return union(union(corpus,neck,.033),head,.019)+np.maximum(-socket,0)*.62


def pigment(p,n):
    if p.z>.055 and p.y>.091:
        return GREEN
    if p.z>.089-max(.0,p.y)*.71 and p.y>-.068:
        return BREAST
    if p.z<-.137:
        return VELVET
    return SADDLE if p.y>.028 else PEWTER


def tract(s,p,n,col):
    if p.z>.199 and .116<p.y<.178 or ((p.z-.177)/.011)**2+((p.y-.166)/.008)**2<1:
        return
    if p.z>.067 and p.y>.088:
        s.contour(p,n,-Z-.7*Y,.0084,.0032,.00094,col)
    else:
        s.contour(p,n,-Z-Y*max(0,(p.z-.056)*9),.029,.011,.0023,col)


def spatula(v,sign):
    width = (.018+.004*v-.003*sin(5.3*v))*max(.007,1-v**9)**.53
    return width,-.017*v+.004*v**5,(.009+.016*(1-v)**2 if sign>0 else .0056)*max(.029,1-v**11)**.56


def model(s):
    s.mantle(field,(-.13,-.11,-.27),(.13,.25,.26),.0027,[430,3400,20000],pigment,tract)
    eyes(s,(.0425,.166,.177),.0067,(74,46,22),(45,38,28),.04,.26)
    jaws(s,(.148,.185),.113,spatula,lambda v,b,x,h:(206,164,50) if v<.924 or abs(x)>.42 else (46,40,28),
         (.32,.65,.0043))
    legs(s,-.094,(220,95,28),PEWTER,web=1.28,scale=1.12)
    rectrices(s,lambda t:WHITE,.293,.074,.042,.024,8)
    for i in (-1,0,1):
        for j in range(10):
            def curl(t):
                return V((.012*i+.00091*j,.076+.022*sin(4.4*t-1.11),-.230-.023*cos(4.4*t-1.11)))
            if s.lod==2:
                s.tube(curl,lambda u:.00105*(1-u*.58),VELVET,7,18,4,V((1,0,0)))
    primary = [(.311,-.118),(.347,-.116),(.381,-.10),(.413,-.082),(.44,-.058),
               (.464,-.033),(.483,-.006),(.505,.02),(.517,.044),(.505,.066)]
    def arm(t):
        return .046+.305*t,.093-.023*sin(t*5.56),.124-.047*t
    def paint(row,j,t):
        if row==10 and j>2:
            return (62,61,139)
        return SADDLE if row>=12 else (73,67,62)
    def hand(t):
        return .055+.231*t,-.129-.017*sin(t*3.23)
    wings(s,arm,primary,13,SADDLE,paint,hand,.102,.218,.268,.30,drake=True)

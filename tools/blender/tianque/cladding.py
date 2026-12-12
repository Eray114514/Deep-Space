"""Form the second skin on each load-bearing bay in its own construction plane."""
from mathutils import Vector
from math import hypot
import random

def jacket(name,points,sizes,coats):
    rng=random.Random(name+'/envelope/04')
    service=random.Random(name+'/service/01')
    rim=name.startswith(('Equator','Residence','Works'))
    terminal=name.startswith(('Passenger','Capital','Freight'))
    out=[]
    start=0
    for q in map(int,sizes):
        loop=points[start:start+q]
        rgb=coats[start,:3]
        kind=coats[start,3]
        start+=q
        if q!=4 or kind!=0 or max(rgb)<.052: continue
        a,b,c,d=map(Vector,loop)
        w,h=min((a-b).length,(c-d).length),min((a-d).length,(b-c).length)
        if w<h:
            a,b,c,d=b,c,d,a
            w,h=h,w
        # The narrow members are already reveals, conduits or single mullions.
        threshold=212 if terminal else 522 if rim else 496
        if h<threshold or w<(171 if terminal else 544) or w*h<1.6*threshold**2: continue
        n=(b-a).cross(d-a).normalized()
        if n.y<-.4 and rng.random()<.54: continue
        if n.dot((c-b).cross(d-b).normalized())<.78: continue
        if not terminal and rng.random()<.30: continue
        if n.y>.55 and max(rgb)>.35: colour='ivory'
        else: colour=('pearl' if max(rgb)>.22 else 'alloy' if max(rgb)>.15 else 'slate')
        def projected(i,j,z):
            u,v=i/w,j/h
            return tuple(a.lerp(b,u).lerp(d.lerp(c,u),v)+n*z)
        def panel(x,y,s,t,z,base,finish,wall='steel',corner=0,lip=0):
            if s<=0 or t<=0: return
            k=min(corner,t*.33,s*.3)
            def vertices(m,l):
                lo,hi=x+m,x+s-m
                top,bottom=y+t-m,y+m
                poly=[(lo,bottom),(hi,bottom),(hi,top),(lo,top)] if not k else [
                    (lo+k,bottom),(hi,bottom),(hi,top-k),(hi-k,top),(lo,top),(lo,bottom+k)]
                return [projected(i,j,l) for i,j in poly]
            lower=vertices(0,base)
            top=vertices(lip,z)
            out.append((finish,top))
            for i in range(len(top)):
                out.append((wall,[lower[i-1],lower[i],top[i],top[i-1]]))
        # Broad sweeping surfaces read as faceted shields over a continuous
        # flexure. A sloping lip seats each skin into the larger parent part.
        t=min(101 if not terminal else 42,h*.072)
        seam=max(t*.125,1.4)
        l=h*.028
        run=w-2*l
        x=l
        count=min(10,max(1,round(w/(900 if terminal else 1720))))
        if count>1 and w/h<2: count=2
        for i in range(count):
            dx=run if i==count-1 else run/(count-i)*rng.uniform(.68,1.24)
            y=l
            depth=h-2*l
            panel(x,y,dx-seam,depth,t*.48,-t*.21,'basalt','steel')
            step=dx-seam*1.9
            fasten=min(step,depth)*.06
            tone=colour if rng.random()<.78 else 'pearl' if colour=='ivory' else 'steel'
            # Make the overlap a run of unequal plates. Return the long edge
            # around a gap to reveal either the tram glazing or a pipe trench.
            if (i==0 or rng.random()<.31) and h>threshold*1.19:
                gap=depth*rng.uniform(.069,.186)
                width=depth*rng.uniform(.16,.34)
                level=y+width
                panel(x,y,step,width,t*.96,t*.21,tone,'alloy',fasten,t*.094)
                panel(x,level+gap,step,depth-width-gap,t,t*.26,tone,'slate',fasten,t*.083)
                panel(x+t*.16,level+gap*.14,step-t*.32,gap*.59,t*.57,t*.4,
                      'glass' if rng.random()<.58 else 'cells','seam')
                panel(x,level+gap*.766,step,gap*.078,t*.81,t*.44,'copper')
                if rng.random()<.32:
                    panel(x+step*.086,level+gap*.68,step*.24,gap*.078,t*.69,t*.51,'atrium')
                # Break up long voids with tapered piers rooted in the
                # reveals, with a bright metal cap at the expansion end.
                if step>640 and gap>38:
                    pitch=step/max(2,round(step/service.uniform(255,468)))
                    for j in range(1,round(step/pitch)):
                        p=x+j*pitch
                        panel(p-gap*.123,level-gap*.045,gap*.246,gap*1.09,
                              t*1.016,t*.43,'alloy','steel',gap*.08,gap*.027)
                        panel(p-gap*.052,level+gap*.09,gap*.104,gap*.82,
                              t*1.043,t,'slate','steel')
            else:
                panel(x,y,step,depth,t,t*.24,tone,'alloy',fasten,t*.085)
            # A removable edge strip runs under the inboard seam. Keep
            # the field of each shield free for the larger mounted plant.
            if min(step,depth)>450 and service.random()<.74:
                unit=min(14.,step*.014,depth*.013)
                u=x+fasten+unit
                v=y+depth-unit*8.6
                length=step-2*(unit+fasten)
                panel(u,v,length,unit*6.2,t+.67*unit,t-unit,'seam','steel',unit*1.4,unit*.22)
                for j,coat in enumerate(('alloy','steel','copper' if service.random()<.41 else 'slate')):
                    panel(u+unit,v+(1.12+j*1.56)*unit,length-2*unit,unit*(1.07 if j else .63),
                          t+unit*(1.2+.22*j),t+.48*unit,coat,'slate',unit*.24,unit*.12)
                # Saddle and gland share the same offsets as their runs.
                for f in (.046,.927,service.uniform(.26,.65)):
                    p=u+length*f
                    panel(p,v-.55*unit,unit*2.7,unit*7.3,t+unit*2.07,t-unit,'alloy','steel',unit*.71,unit*.41)
                if service.random()<.5:
                    p=u+length*.66
                    panel(p,v-.33*unit,length*.209,unit*6.9,t+unit*2.32,t,'slate','blue',unit*2,unit*.61)
                    panel(p+2*unit,v+unit,length*.139,unit*3.1,t+unit*2.52,t+unit*2.21,
                          'pearl' if service.random()<.54 else 'alloy','steel',unit)
            if step>324 and depth>212:
                p=rng.random()
                a0=x+step*.085
                b0=y+.686*depth
                if p<.21 and rim:
                    # Offset paired maintenance lids with a recessed seam
                    # and an asymmetric hinge bar on the uphill edge.
                    ww=step*rng.uniform(.36,.72)
                    hh=depth*rng.uniform(.13,.21)
                    panel(a0,b0,ww,hh,t*1.065,t*.94,'basalt','steel',hh*.18)
                    for j in (0,1):
                        xx=a0+ww*(.035+j*.465)
                        panel(xx,b0+hh*.09,ww*.427,hh*.81,t*1.13,t*1.014,
                              'pearl' if j else 'alloy','steel',hh*.1,t*.026)
                        panel(xx+ww*.06,b0+hh*.72,ww*.31,hh*.096,t*1.155,t*1.1,'steel')
                    panel(a0+ww*.072,b0+hh*.16,ww*.086,hh*.091,t*1.16,t*1.1,'red')
                elif p<.44:
                    ww=step*rng.uniform(.15,.55)
                    hh=depth*.145
                    panel(a0,b0,ww,hh,t*1.16,t*.92,'blue','alloy',t*.31)
                    panel(a0+ww*.06,b0+hh*.09,ww*.88,hh*.81,t*1.18,t*1.08,'seam')
                    blades=max(3,min(11,round(ww/77)))
                    for j in range(blades):
                        panel(a0+ww*(.08+j*.86/blades),b0+hh*.11,ww*.49/blades,hh*.76,t*1.25,t*1.01,'steel')
                elif p<.66:
                    panel(a0,b0,step*.75,depth*.081,t*1.12,t*.87,'slate','alloy')
                    panel(a0,b0,step*.68,depth*.042,t*1.16,t*1.01,'copper')
                    panel(a0,b0,step*.22,depth*.041,t*1.23,t*1.10,'red')
                elif p<.91:
                    panel(a0,b0,step*.47,depth*.08,t*1.07,t*.82,'pearl','alloy')
                    panel(a0+step*.023,b0+depth*.051,step*.14,depth*.014,t*1.08,t,'steel')
            x+=dx
            run-=dx
    return out

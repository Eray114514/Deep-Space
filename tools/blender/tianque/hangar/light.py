"""Vertex irradiance in linear RGB. Shapes are in the same metres as the lamps."""
import math
import numpy as np
from mathutils import Vector

def irradiance(pos,nrm):
    x,y,z=pos.T
    nx,ny,nz=nrm.T
    def rgb(a,col): return a[:,None]*np.asarray(col,np.float32)
    def gain(u,v,w):
        t=u*u+v*v+w*w
        # Squared attenuation with smooth tail. No abrupt cut at a bay.
        return 1/(1+t)**2
    # The upper deck receives a cool grazing wash, while crevices catch
    # only bounced light from the ground.
    down=np.maximum(-ny,0)
    up=np.maximum(ny,0)
    light=rgb(.058+.031*down+.052*up,(.69,.783,.94))
    light+=rgb(.39*gain(x/32,y/47,(z+94)/46),(.82,1.,1.02))
    # The pale deck throws the floods back up into the vault.
    vault=np.clip((y-24)/16,0,1)
    light+=rgb(vault*(.2+.3*down)*(.55+.45*gain(x/52,0,(z+94)/80)),(.74,.9,1.))
    # Rows of large softboxes above the departure lanes.
    axial=np.maximum(.17,.61*ny+.39)
    for s in (-1,1):
        for i in range(7):
            z0=-22.9-i*24.16
            p=1.1 if 2<=i<=4 else .49 if i in (0,6) else .63
            light+=rgb(p*axial*gain((x-s*14.4)/21,y/57,(z-z0)/21),(.75,1,1.04))
            light+=rgb(p*axial*.45*gain((x-s*40)/19,y/36,(z-z0)/18),(.56,.79,.97))
            light+=rgb(.37*gain((x-s*16)/9,(y-52)/11,(z-z0)/16),(.94,.99,1))
            light+=rgb(.46*gain((x-s*40)/10,(y-52)/12,(z-z0)/17),(.65,.78,1))
            # The galleries provide a chain of independent light pools.
            q=.68 if i in (0,2,4,5) else .48
            h=1-.36*down
            c=(1,.54,.24) if (s==1 and i in (1,2,5)) or (s==-1 and i in (0,2,3)) else (.61,.91,1)
            light+=rgb(h*q*gain((x-s*56.1)/16,y/24,(z-z0)/12),c)
            light+=rgb(1.13*gain((x-s*59.7)/10,(y-13.4)/4.21,(z-z0)/7.6),c)
            light+=rgb(.75*gain((x-s*57.17)/8.71,(y-22.1)/6.7,(z-z0)/10.81),(.66,.84,1))
            light+=rgb(.31*gain((x-s*55.8)/11,(y-36.5)/6.73,(z-z0)/10.66),(.73,.85,.96))
            light+=rgb(.68*gain((x-s*54)/8.72,(y-31.6)/8.3,(z-z0+12.08)/5),(.86,.95,1.))
            # Service hatches under the crew platform and amber sill lights.
            for t in (-1,1):
                light+=rgb(1.84*gain((x-s*55.61)/4.98,(y-.76)/2.14,(z-z0-t*8.14)/2.67),(1,.386,.134))
            if i in ([0,3,6] if s>0 else [1,4,5]):
                light+=rgb(1.39*gain((x-s*59.5)/7.04,(y-2.41)/5.5,(z-z0)/6.72),(.91,1,.97))
        # Threshold lifts, painted caution panels, centreline markers.
        light+=rgb(.42*gain((x-s*45.9)/12,(y-19.3)/26,(z+8.8)/12),(.42,.64,.98))
        light+=rgb(2.4*gain((x-s*51.41)/3.9,(y-.5)/8.71,(z+12.81)/3.3),(1,.63,.24))
        light+=rgb(1.17*gain((x-s*61.4)/6.25,(y-3.85)/7.4,(z+13.19)/5.7),(.86,1,.98))
        light+=rgb(.49*gain((x-s*51.7)/16.61,(y-46.91)/11.64,(z+11.77)/14.44),(.65,.81,1))
        for t in (-1,1):
            light+=rgb(2.4*gain((x-s*18.6)/2.2,y/1.53,(z+94+t*29.41)/2.37),(.97,1,.87))
        for k in range(5):
            light+=rgb(.79*gain((x-s*21.29)/1.8,y/1.07,(z+124-k*16)/1.77),(.91,.97,.94))
        light+=rgb(.92*gain((x-s*5.7)/3.1,(y-2.1)/4.4,(z+178.96)/3.7),(.43,.92,.79))
        for k in range(5):
            light+=rgb(.72*gain((x-s*(12.42+7.82*k))/8.3,(y-15.91)/8.11,(z+179)/9.91),(.71,.91,1))
    light+=rgb(1.04*gain(x/13.41,(y-8.6)/12.44,(z+177.41)/11.2),(.84,.91,1.))
    light+=rgb(.61*gain(x/18.5,(y-27)/16.7,(z+174.91)/18.67),(.79,.84,.86))
    light+=rgb(.68*gain(x/28.61,(y-47.6)/15.4,(z+12.68)/19.61),(.89,.94,1))
    light+=rgb(.45*gain(x/9.81,(y-1.6)/9.4,(z+154)/31.67),(.49,.81,1.))
    light+=rgb(.72*gain((x+38.44)/19,(y-33.41)/17,(z+120.64)/22.31),(.98,.84,.65))
    light+=rgb(.44*gain(x/48,(y-39.71)/8.8,(z+120.6)/6.21),(.71,.89,1.))
    # Model the cosine response to banks behind the return cheeks. Hot
    # underside fittings pick out the posts but leave deep ribs in shadow.
    direction=nx*(-x/66)+ny*.74+nz*((-92-z)/114)
    light*=np.clip(.46+.39*direction,.215,.88)[:,None]
    light*=np.where((y<.045)&(np.abs(x)<44),.615,1.)[:,None]
    for i in range(8):
        # Strips in the rib webs graze the panels on both sides.
        near=np.maximum(0,np.abs(z+10.82+i*24.16)-1.6)/5.2
        light+=rgb(.62*vault/(1+near**2)**2,(.62,.86,1.))
    for s in (-1,1):
        light+=rgb(.92*gain((x-s*2.88)/.78,y/.61,(z+159)/28),(.16,.53,.44))
        for i in range(7):
            z0=-22.9-i*24.16
            for t in (-1,1):
                light+=rgb(1.81*gain((x-s*55.61)/3.41,(y-.76)/2.07,(z-z0-t*8.14)/2.17),(1,.341,.133))
            light+=rgb(.53*gain((x-s*55.48)/6,(y-17.02)/5,(z-z0)/6.7),(.93,.85,.67))
            light+=rgb(.31*gain((x-s*59.7)/10,(y-13.4)/3.04,(z-z0)/7.6),(.6,.91,.89))
        for t in (-1,1):
            light+=rgb(2.4*gain((x-s*18.6)/1.52,y/1.53,(z+94+t*29.41)/1.71),(.97,1,.87))
    return light

def store_light(pos,nrm):
    x,y,z=pos.T
    nx,ny,nz=nrm.T
    light=np.zeros_like(pos)
    light+=np.array([.046,.058,.081],np.float32)
    def softbox(point,shape,col,scale):
        dx,dy,dz=point[0]-x,point[1]-y,point[2]-z
        norm=np.maximum(.17,np.sqrt(dx*dx+dy*dy+dz*dz))
        incidence=.24+.76*np.clip((nx*dx+ny*dy+nz*dz)/norm,0,1)
        p=1+(dx/shape[0])**2+(dy/shape[1])**2+(dz/shape[2])**2
        light[:]+=np.array(col,np.float32)*(scale*incidence/p**2)[:,None]
    for s in (-1,1):
        for i in range(5):
            z0=-188-i*7.1
            softbox((s*3.76,8.52,z0),(6,12,5.6),(.73,.88,.95),1.72)
            softbox((s*11.01,7.04,z0),(5,9,4.2),(1,.63,.36) if i%2 else (.95,.85,.59),1.22)
            softbox((s*12.35,2.14,z0),(4,5.9,3.8),(.96,.63,.28),1.23)
            softbox((s*6.66,.35,z0),(2.03,1.71,2.01),(1,.38,.07),1.54)
        softbox((s*5.47,2,-187),(4.81,5.04,3.79),(.34,1,.84),1.84)
        softbox((s*8.67,4.23,-187.93),(6.1,7.26,4.1),(1,.68,.38),1.45)
        softbox((s*8.55,3.71,-217.12),(5.4,6.45,3.8),(.67,.87,1),1.31)
    softbox((0,5.7,-189),(12,9.1,6.3),(.72,.86,1),1.32)
    softbox((0,4.6,-215),(8.2,8.1,5.9),(.56,.82,1),1.22)
    light*=.48
    for s in (-1,1):
        softbox((s*5.01,2.1,-186.84),(1.72,2.86,1.96),(.42,1,.85),1.63)
        softbox((s*11.74,2.82,-188.33),(4.34,2,2.54),(.93,.68,.39),1.56)
        for i in range(5):
            softbox((s*6.66,.35,-188.86-i*6.28),(1.45,1.2,1.67),(1,.42,.12),2.71)
    return light

def finish(p,n,store):
    # Linear film transmission through abrasion and local iron oxide.
    # Scale is in metres. The warm colour cast is strongest below the tie
    # rails and sensor racks, where airborne grit settles during service.
    x,y,z=p.T
    a=np.sin(x*2.39+z*.91+y*.82)*np.sin(x*1.1-z*.77+y*2.34)
    b=np.sin(x*6.66+y*3.18-z*2.39)*np.sin(y*12.01-z*8.46+x*2.75)
    c=np.sin(x*18.51+z*13.9+y*7.9)*np.cos(z*25.39+x*11.1+y*24.21)
    wear=1+a*.19+b*.126+c*.115
    residue=np.maximum(0,(1-y*.67))*(1-np.maximum(n[:,1],.0))*(.18+.29*np.maximum(a,0))
    if store:
        lum=np.where(y>7.12,.73,.89)
        lum*=np.where((y<.031)&(np.abs(x)<4.191),.77,1)
    else:
        lum=.64+.266*np.exp(-((y-1.42)/3.2)**2)
        lum*=np.where((y<.032)&(np.abs(x)<32),.91,1.)
    return np.column_stack([lum*wear*(1-residue*.5)*1.028,lum*wear*(1-residue*.81),
                            lum*wear*(1-residue)*.914])

def fixtures(tree,points,normals,centres,store):
    # Trace the nearest two rows of area lights against the real inner
    # geometry. The indirect base remains in shadow; only the direct lobe
    # drops out when a cabinet, clamp or transverse web shades a receiver.
    x,y,z=points.T
    height=y+22
    if store:
        xx=np.where(np.abs(x)>8.45,11.06,3.74)*np.sign(x+.00001)
        yy=np.where(np.abs(x)>8.45,6.83,8.67)
        zz=np.clip(np.round((z+187)/6)*6-187,-217,-187)
        front=(z>-190)&(np.abs(x)>4.65)
        xx=np.where(front,np.sign(x)*np.where(np.abs(x)>8,11.73,5.1),xx)
        yy=np.where(front,np.where(height>3.1,6.02,3.05),yy)
        zz=np.where(front,-188.16,zz)
        side=1.36
    else:
        edge=np.abs(x)>48
        xx=np.where(np.abs(x)>28,39.9,15.9)*np.sign(x+.00001)
        xx=np.where(edge,np.sign(x)*np.where(height>18,47.13,55.91),xx)
        yy=np.where(edge,np.where(height>18,31.61,15.9),52.16)
        zz=np.clip(np.round((z+22.9)/24.16)*24.16-22.9,-167.86,-22.9)
        side=3.63
    lights=np.column_stack([xx,yy-22,zz])
    distance=np.linalg.norm(lights-points,axis=1)
    cosine=np.clip(np.sum(normals*(lights-points),axis=1)/np.maximum(.001,distance),0,1)
    bright=np.zeros(len(points),'f')
    for i in np.flatnonzero(cosine>.031):
        p=Vector(points[i])
        delta=Vector(centres[i])-p
        p+=Vector(normals[i])*.017+delta*min(.31,.038/max(delta.length,.0001))
        target=Vector(lights[i])
        for ds,db in ((-.4,-.79),(.34,.07),(.01,.71)):
            ray=target+Vector((ds*side,0,db*side))-p
            depth=ray.length
            if depth<.06 or tree.ray_cast(p,ray/depth,max(.02,depth-.04))[3] is None:bright[i]+=1/3
    energy=(.365+.992*bright*np.power(cosine,.673))[:,None]
    return energy*np.array([1.034,.974,.931],'f')

def occlusion(tree,points,normals,centres):
    values=np.empty(len(points),'f')
    samples=7
    rays=[]
    for i in range(samples):
        r=math.sqrt((i+.5)/samples)
        rays.append((r*math.cos(2.39996323*i),r*math.sin(2.39996323*i),math.sqrt(1-r*r)))
    up=Vector((0,1,0))
    axis=Vector((1,0,0))
    # Include the adjacent faces. A very small in-face step avoids hitting
    # the coplanar edge itself, while preserving narrow throats and hatches.
    for i,(point,normal,centre) in enumerate(zip(points,normals,centres)):
        n=Vector(normal)
        p=Vector(point)
        d=Vector(centre)-p
        p+=d*min(.24,.041/max(d.length,1e-5))+n*.029
        u=n.cross(axis if abs(n.y)>.92 else up).normalized()
        v=n.cross(u)
        acc=0.
        for a,b,c in rays:
            distance=tree.ray_cast(p,u*a+v*b+n*c,4.71)[3]
            if distance is not None:acc+=1-distance/4.71
        values[i]=.126+.874*(1-acc/samples)**1.72
    return values

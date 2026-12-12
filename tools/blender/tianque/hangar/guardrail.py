"""Warehouse crash barriers with turned stanchions and a removable lamp."""
from fittings import *

def barrier(f,u):
    # Closed upright returns, not cut-open pipes. Stanchions bolt into the
    # steel toe plate. The contact sleeve is retained by split shaft collars.
    rounded(f,u,.098,10.227,.301,.196,5.871,D,.032,.008)
    for t in (-1,1):
        f.link((u+t*.124,.184,4.41),(u+t*.124,.184,10.176),.047,T,12)
        for q in (4.752,7.23,9.811):
            f.link((u+t*.095,.187,q),(u+t*.095,.226,q),.043,STEEL,6)
    for z in (4.916,7.338,9.648):
        g=horizontal(f,u,z)
        lathe(g,0,0,[(.114,.176),(.114,.23,IRON),(.108,.237,EDGE),(.084,.245,S),
                     (.082,.323,IRON),(.077,.331,STEEL),(.059,.341,D),(.056,.357,RUBBER),
                     (.048,.36,S),(.048,.919,IRON),(.062,.927,STEEL),(.07,.936,S),
                     (.07,.964,BRONZE),(.057,.974,MUSTARD),(.057,1.048,MUSTARD)],20)
        for t in (-1,1):
            lathe(g,.093*t,0,[(.016,.226),(.014,.252,EDGE),(.008,.258,D)],6)
        for y in (.586,1.065):
            f.link((u,y,z-.084),(u,y,z+.084),.106,MUSTARD if y>1 else S,20)
            f.link((u,y,z-.059),(u,y,z+.059),.114,BRONZE if y>1 else IRON,20)
        for t in (-1,1):
            side=Plane(f.p(u,0,0),-f.n*t,f.v)
            lathe(side,-t*z,.585,[(.023,.047),(.021,.068,STEEL),(.012,.069,SEAL)],8)
    cable(f,[(u,.592,4.986),(u,.592,4.718),(u,.592,4.589),
             (u,.756,4.558),(u,.94,4.558),(u,1.067,4.614),(u,1.067,4.892),
             (u,1.067,9.693),(u,1.067,9.891),(u,.963,10.013),
             (u,.822,10.023)],.0375,MUSTARD,18,1.94)
    f.link((u,.586,4.811),(u,.586,10.033),.057,A,16)
    for a,b in ((4.85,5.31),(7.021,7.15),(7.453,7.619),(9.033,9.41)):
        f.link((u,1.067,a),(u,1.067,b),.079,BRONZE if a<5 else T,18)
        for t in (a,b):
            f.link((u,1.067,t-.007),(u,1.067,t+.007),.084,EDGE,18)
    # Downward-facing fillets direct the marker onto the aisle. Turned rubber
    # bumper, steel retaining rings and a seam for the removable slide-out.
    g=horizontal(f,u,10.102)
    lathe(g,0,0,[(.162,.021),(.184,.048,RUBBER),(.184,.128,SEAL),(.163,.151,IRON),
                 (.161,.219,STEEL),(.153,.23,S),(.148,.641,TE),(.154,.66,EDGE),
                 (.161,.681,IRON),(.164,.706,D),(.158,.718,IRON),(.158,.762,MUSTARD),
                 (.146,.783,MUSTARD),(.142,.841,RUBBER)],32)
    rounded(f,u,.875,10.273,.354,.178,.483,IRON,.058,.015,5)
    rounded(f,u,.856,10.297,.325,.144,.069,S,.049,.008)
    rounded(f,u,.855,10.304,.278,.091,.028,SEAL,.029,.008)
    rounded(f,u,.857,10.309,.212,.048,.013,BRONZE,.017,.004,3)
    for k in range(5):
        f.fill(u+.038*(k-2),.859,.033,.031,10.316,LAMP if k>0 else FIRE,.008)
    rounded(f,u,.422,10.257,.254,.333,.159,IRON,.054,.009)
    gasket(f,u,.422,10.26,.227,.303,.041,.009,D)
    slot(f,u,.421,10.263,.164,.158,5,A)
    for y in (.307,.533):
        thread(f,u,y,10.261,.027)
    for t in (-1,1):
        thread(f,u+t*.122,.852,10.305,.026)
        g=Plane(f.p(u,0,0),-f.n*t,f.v)
        g.fill(-t*10.012,.874,.157,.028,.179,MUSTARD)

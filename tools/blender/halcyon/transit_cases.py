"""Moulded flight cases and rack restraints in ship space (metres)."""
from mathutils import Vector
from .expedition_assemblies import casting


def build(k):
    for i in range(2):
        for s in (-1, 1):
            case(k, s, 9.80+1.04*i, i+1, False)
        case(k, -1, 9.80+1.03*i, i+3, True)


def case(k, s, z, number, rack):
    cx, base, height, radius, width = (2.08,.800,.70,.42,.395) if rack else (2.07,.009,.61,.435,.375)
    front = cx-radius
    shoulder = height-.126
    ink = 'crateOrange' if number == 1 and s < 0 else 'crateGrey'
    right, up = (0,0,s), (0,1,0)

    def at(x, y, w):
        return (s*(front+x), base+y, z+s*w)

    def box(key, x, y, w, dx, dy, dw, bevel):
        k.box(key,(dx,dy,dw),at(x,y,w),bevel=bevel)

    # A chamfered perimeter with a stepped seal. The recessed faces sit
    # inside the running edges, so a strap bears on the rim and corner pads.
    def ring(y, inset):
        x, w, d = radius-inset, width-inset, .049
        return [at(radius+px,y,pw) for px,pw in (
            (-x+d,-w),(x-d,-w),(x,-w+d),(x,w-d),(x-d,w),(-x+d,w),(-x,w-d),(-x,-w+d))]
    casting(k,'case-shell',ink,[ring(.023,.037),ring(.068,.021),
            ring(shoulder-.034,.021),ring(shoulder-.014,.009)],.008)
    casting(k,'case-tray','metalDark',[ring(0,.026),ring(.013,.006),ring(.049,.006)],.006)
    casting(k,'case-seal','rubber',[ring(shoulder-.018,.008),ring(shoulder+.004,.008)],.003)
    casting(k,'case-lid',ink,[ring(shoulder,.004),ring(height-.049,.004),
            ring(height-.019,.033)],.008)
    for sign in (-1,1):
        # Replaceable stacking shoes and a recessed over-centre catch.
        box('metalDark',radius,height-.021,sign*(width-.091),2*radius-.102,.042,.076,.011)
        box('trim',.014,shoulder-.021,sign*.282,.042,.161,.079,.011)
        box('rubber',-.005,shoulder-.024,sign*.282,.016,.133,.052,.005)
        box('metal',-.016,shoulder-.033,sign*.282,.023,.084,.040,.006)
        for h in (shoulder-.063,shoulder+.024):
            k.rev('metal',[(0,0),(.010,0),(.010,.060),(0,.060)],
                  at(-.017,h,sign*.282-.030),right,16)
        # Recessed end grip with a separate stainless bail and hinges.
        box('panelDark',radius,height*.53,sign*(width-.018),.367,.157,.028,.012)
        for x in (radius-.142,radius+.142):
            box('metalDark',x,height*.54,sign*width,.047,.094,.035,.008)
        k.rev('metal',[(0,0),(.018,0),(.018,.28),(0,.28)],
              at(radius-.14,height*.56,sign*(width+.009)),(s,0,0),20)
        # Twin raised compression ribs return away from the lid and sill.
        for x in (radius-.282,radius+.282):
            box(ink,x,shoulder*.49,sign*(width-.016),.058,shoulder-.169,.030,.011)
    box('metalDark',.012,height*.48,0,.026,.188,.289,.011)
    box('panelGrey',-.003,height*.48,0,.012,.150,.257,.005)
    k.label(('P' if s < 0 else 'S')+' / '+str(number).zfill(2),.042,
            at(-.009,height*.48+.016,0),right,up,'decalLight')
    k.label('ROCK CORE' if rack else 'FIELD KIT',.019,
            at(-.009,height*.48-.043,0),right,up,'decalLight')
    if not rack:
        for w in (-.179,.179):
            box(ink,.017,shoulder*.54,w,.035,shoulder-.155,.052,.013)
        return
    for w in (-.199,.199):
        # Shallow load spreaders keep the webbing clear of the seal and
        # transfer tension into both faces and the crown of the lid.
        box('rubber',radius,height-.008,w,2*radius-.087,.018,.062,.007)
        for x in (.008,2*radius-.008):
            box('trim',x,height*.492,w,.034,height-.079,.058,.009)
        # A continuous strip follows the x/y section between both
        # shelf lips. The tangent at each turn sets the webbing thickness.
        path=[(-.059,-.042),(-.052,-.015),(-.026,.018),(-.012,.045),
              (-.012,height-.035),(-.007,height-.015),(.003,height-.002),
              (.019,height+.004),(2*radius-.019,height+.004),
              (2*radius-.003,height-.002),(2*radius+.009,height-.015),
              (2*radius+.012,height-.035),(2*radius+.012,.023),
              (2*radius+.027,-.012),(2*radius+.027,-.038)]
        strips=[]
        for i,(x,y) in enumerate(path):
            tx,ty=(Vector(path[min(len(path)-1,i+1)]) - Vector(path[max(0,i-1)])).normalized()
            strips.append([at(x-ty*t,y+tx*t,w+dw) for t,dw in
                           ((-.003,-.022),(-.003,.022),(.003,.022),(.003,-.022))])
        casting(k,'woven-tie','fabricOrange',strips,0)
        box('metalDark',-.058,-.040,w,.049,.058,.081,.008)
        # A ratchet on two pivots. The strap returns through the lower roller.
        for v in (-.032,.032):
            box('metalDark',-.028,.359,w+v,.039,.127,.011,.004)
        for h in (.313,.401):
            k.rev('metal',[(0,0),(.010,0),(.010,.089),(0,.089)],
                  at(-.031,h,w-.0445),right,18)
        box('metal',-.044,.37,w,.016,.077,.050,.004)
        box('trim',-.050,.372,w,.012,.038,.033,.003)
        box('paintYellow',-.055,.345,w,.007,.010,.038,.002)

"""Print artwork for the expedition vessel. Run with desktop Python and Pillow."""
from pathlib import Path
from math import sin, cos, exp
from PIL import Image, ImageDraw, ImageFont

sheet = Image.new('RGB', (1024, 1024), '#e4d8b9')
draw = ImageDraw.Draw(sheet)

def font(size, bold=False):
    name = 'consolab.ttf' if bold else 'consola.ttf'
    return ImageFont.truetype(name, size=size)

def type_at(x, y, string, size, ink, bold=False):
    draw.text((x, y), string, font=font(size, bold), fill=ink)

# A relief plate from a fictional field notebook, printed in six spot colours.
def relief(x, y):
    u, v = (x-515)/225, (y-265)/184
    return (.60*cos(2.6*u+1.3*v+sin(3*v)) + .48*sin(3.2*v-.9*u)
            + .19*cos(5.8*u+v)*sin(5.1*v+.7*u) + .55*exp(-u*u-1.6*v*v))

inks = ['#789c9a','#9fb3a2','#c1c9a7','#d0c49c','#cab589','#b9a17b']
pixels = sheet.load()
for y in range(80, 447):
    for x in range(33, 991):
        level = (relief(x,y)+1.6)*6.5
        band = min(5,max(0,int(level/3.7)))
        ink = inks[band]
        if level%1 < .08:
            ink = '#736a54' if int(level)%4==0 else '#a59777'
        if (x-33)%96==0 or (y-80)%73==0:
            ink='#9a9a83'
        pixels[x,y]=tuple(int(ink[i:i+2],16) for i in (1,3,5))
type_at(32,16,'K E P L E R    B A S I N',34,'#21383c',True)
type_at(714,26,'FIELD ATLAS   /   SHEET 07',18,'#31464a')
for x,y,tag in [(266,189,'A1'),(498,282,'A2'),(811,235,'B1')]:
    draw.ellipse((x-6,y-6,x+6,y+6),outline='#9a3c20',width=3)
    type_at(x+9,y-16,tag,16,'#78341e',True)
draw.line([(267,189),(351,218),(393,204),(498,282),(583,266),(715,300),(811,235)],fill='#a25032',width=2)
type_at(32,457,'TRANSECT  04      /      CONTOUR INTERVAL  20 M',18,'#30474a')
draw.rectangle((835,474,980,479),fill='#3c4c4b')
type_at(837,447,'0        2 km',16,'#30474a')
# The second half carries two separately framed and UV-mapped instrument plates.
draw.rectangle((0,512,1024,768),fill='#203837')
draw.rectangle((0,512,20,768),fill='#dd8150')
type_at(50,529,'H A L C Y O N',70,'#f2e4c5',True)
type_at(783,536,'/ VII',56,'#e3965b',True)
draw.line((52,625,968,625),fill='#83948c',width=2)
type_at(53,646,'EXPEDITION SURVEYOR     /     HX-2291',34,'#dad8bc')
type_at(56,711,'SINGLE OCCUPANCY                     PRESSURE VESSEL  07',22,'#a6b8ab')
draw.rectangle((0,768,1024,1024),fill='#d1c5a4')
draw.rectangle((32,796,241,990),fill='#2e4442')
type_at(67,815,'02',104,'#efe1bf',True)
type_at(279,805,'SAMPLE STORAGE',54,'#233936',True)
type_at(283,894,'SEALED CONTAINERS  /  FIELD BAY',29,'#344b47')
for i in range(24):
    x=282+i*21
    draw.line((x,958,x,975 if i%4==0 else 968),fill='#53655d',width=3)
sheet.save(Path(__file__).with_name('survey-plates.png'), optimize=True)


# Fired markings on the ceramic hull. A whole moulded skin carries its print,
# so the contrasting field and the stencilled type share one continuous finish.
im = Image.new('RGB',(1536,1024),'#ced0c7')
draw = ImageDraw.Draw(im)
petrol, light, orange = '#295458', '#d8dad1', '#cf6b36'
draw.polygon([(0,0),(470,0),(293,424),(0,424)],fill=petrol)
for dx in (0,38):
    draw.polygon([(490+dx,0),(501+dx,0),(323+dx,424),(312+dx,424)],fill=orange)
type_at(56,95,'H / C',82,light,True)
type_at(61,227,'F I E L D',32,'#b8ceca')
type_at(61,278,'SURVEY',39,light,True)
type_at(565,86,'H A L C Y O N',105,'#273d3e',True)
type_at(576,253,'EXPEDITION SURVEYOR   /   VII',42,'#4d6261')
draw.line((574,334,1449,334),fill='#7f9088',width=4)
type_at(578,347,'REG. HX-2291',32,'#435855')
draw.rectangle((0,424,1536,447),fill=petrol)
draw.rectangle((0,447,1536,464),fill=orange)
# Separate wing-root marking. White margin is deliberately left around the ink.
draw.rectangle((0,512,1536,1024),fill='#cdd0c8')
draw.polygon([(0,512),(556,512),(320,1024),(0,1024)],fill=petrol)
draw.polygon([(573,512),(640,512),(404,1024),(337,1024)],fill=orange)
type_at(55,612,'07',190,light,True)
type_at(710,608,'LIFT  /  02',78,'#2e4343',True)
type_at(718,749,'INTAKE CLEARANCE',41,'#526966')
for i in range(8):
    dx=i*76
    draw.polygon([(718+dx,855),(751+dx,855),(738+dx,885),(705+dx,885)],fill='#6f807a')
im.save(Path(__file__).with_name('hull-markings.png'),optimize=True)

# Engraved equipment legends. Two 4:1 plates share a single equipment atlas.
im=Image.new('RGB',(1024,512),'#303b3b')
draw=ImageDraw.Draw(im)
for y,index,title in [(0,'02','CORE METROLOGY'),(256,'17','FLIGHT DIRECTOR')]:
    draw.rectangle((4,y+4,1019,y+251),outline='#87928b',width=3)
    draw.rectangle((23,y+25,39,y+221),fill='#d89052')
    type_at(60,y+21,title,52,'#e4e7dc',True)
    type_at(771,y+28,'H C / '+index,34,'#d8d9ca',True)
    draw.line((61,y+100,960,y+100),fill='#95a29d',width=3)
    if y==0:
        type_at(61,118,'TRAVERSE AXIS',29,'#c7d0c9',True)
        for i in range(41):
            x=392+i*13
            draw.line((x,174,x,145 if i%5==0 else 160),fill='#d1ceb7',width=3)
        type_at(62,186,'CAL   /   0.25 MM',27,'#d6cdac')
        type_at(390,181,'0         10         20         30         40',18,'#cbd2c6')
    else:
        type_at(61,y+121,'PFD   /   PITCH TRIM',31,'#d9dfd2',True)
        type_at(61,y+181,'LRU  07-416-02      28 VDC',24,'#bcc8bd')
        for i in range(56):
            x=690+i*4
            if ((i*17)%11)<7: draw.rectangle((x,y+128,x+(i%3)+1,y+181),fill='#d5d9cd')
        type_at(685,y+186,'SER  003278',20,'#d2d8c8')
im.save(Path(__file__).with_name('equipment-plates.png'),optimize=True)

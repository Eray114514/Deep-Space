from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).parent
poses = ['meadow-noon','meadow-sunset','forest-noon','forest-sunset','valley','camp','parked','cockpit','lowflight','held','ads']
try:
    font = ImageFont.truetype('segoeui.ttf',16)
except OSError:
    try:
        font = ImageFont.truetype('DejaVuSans.ttf',16)
    except OSError:
        font = ImageFont.load_default()

def sheet(items, path, columns=2, width=512, height=288):
    rows = (len(items)+columns-1)//columns
    if not rows:
        return
    canvas = Image.new('RGB',(columns*width,rows*(height+25)),(24,28,32))
    draw = ImageDraw.Draw(canvas)
    for i,(name,image) in enumerate(items):
        x,y = i%columns*width,i//columns*(height+25)
        if image.exists():
            with Image.open(image) as src:
                src.thumbnail((width,height),Image.Resampling.LANCZOS)
                canvas.paste(src,(x,y+25))
        draw.text((x+7,y+1),name,fill='white',font=font)
    canvas.save(path,quality=91)

for i in range(0,len(poses),3):
    sheet([(mode+' / '+pose,root/mode/pose/'still.jpg') for pose in poses[i:i+3] for mode in ['before','after']],root/f'compare-{i//3+1}.jpg')
sheet([(mode+' / '+p.parent.name,p) for mode in ['index','density'] for p in (root/mode).glob('*/still.jpg')],root/'debug.jpg')
for mode in ['before','after']:
    for i in range(0,len(poses),6):
        sheet([(pose,root/mode/pose/'strip.jpg') for pose in poses[i:i+6]], root/f'{mode}-motion-{i//6+1}.jpg',1,1152,162)
audit = sorted((root/'audit').glob('*.png'))
for i in range(0,len(audit),12):
    sheet([(p.stem,p) for p in audit[i:i+12]],root/f'audit-{i//12+1}.jpg',3,448,252)

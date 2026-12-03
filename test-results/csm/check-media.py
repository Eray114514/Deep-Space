import json
import re
import subprocess
from pathlib import Path
from PIL import Image, ImageStat

root = Path(__file__).parent
report = root.parent / 'csm-report.md'
for target in re.findall(r'\]\(([^)#]+)\)',report.read_text(encoding='utf-8')):
    if '://' not in target:
        assert (report.parent/target).is_file(), target
for source in ['before','after']:
    poses = list((root/source).glob('*/clip.mp4'))
    assert len(poses) == 11, poses
    for clip in poses:
        streams = json.loads(subprocess.check_output(['ffprobe','-v','error','-select_streams','v:0',
            '-show_entries','stream=width,height,nb_frames,duration','-of','json',str(clip)]))['streams']
        stream = streams[0]
        assert (stream['width'],stream['height'],int(stream['nb_frames']),float(stream['duration'])) == (1280,720,24,2.0), clip
        with Image.open(clip.with_name('still.jpg')) as im:
            assert im.size == (1280,720) and max(ImageStat.Stat(im.convert('RGB')).stddev)>5, clip
        with Image.open(clip.with_name('strip.jpg')) as im:
            assert im.size == (1536,216), clip
print('22 videos (1280x720, 24 frames, 2 s), screenshots, frame strips and report links verified.')

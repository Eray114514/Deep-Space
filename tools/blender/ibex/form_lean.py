"""Loads form.py with its LEAN switch on: what is drawn here is for the game, and near to the eye only now and then."""
import sys
from pathlib import Path
ROVER = Path(__file__).resolve().parents[1]/'rover'
sys.path.insert(0, str(ROVER))
# (form.py looks for its letters where the car's pictures are kept, which a fresh copy of the project has not got)
_letters = Path(__file__).resolve().parents[3]/'test-results/rover/lighting/Barlow.ttf'
if not _letters.exists():
    import shutil
    _letters.parent.mkdir(parents=True, exist_ok=True); shutil.copy(ROVER/'media/Barlow.ttf', _letters)
import form
form.LEAN = True

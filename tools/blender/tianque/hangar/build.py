import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent / 'interior'), str(HERE)]

import workshop
from deckplan import Deck
from deckviews import VIEWS, berth

COARSE = {'shell': 3.0, 'graphite': 3.2, 'deck': 1.8, 'print': 3.0, 'tread': 2.6, 'alloy': 6, 'steel': 6, 'seal': 3, 'gloss': 3, 'grille': 5, 'soft': 1}
ADAPT = {'deck': (.35, 4, .16, 260000), 'shell': (.5, 3, .18, 260000), 'graphite': (.7, 2, .26, 280000), 'tread': (.6, 1, .25, 60000)}

workshop.main(workshop.Room('hangar', HERE, ['vault', 'wall', 'pad', 'threshold', 'sternwall', 'apron'], views=VIEWS, berth=berth, kit=Deck,
                            coarse=COARSE, adapt=ADAPT, occlusion=2.2, probes=[('deck', (0, -12.0, -94.0))], white=60.0,
                            chunk=lambda group, fin: 'Glass' if fin == 'glass' else group if group.startswith('Leaf') else 'Hall'))

"""Which 2 km square the fetch scripts are to bake, into public/maps/<id>/ (see src/world/cells.ts).

The first argument is the map's id, p<latitude x 1e5>_<longitude x 1e5>.
"""
import math, os, re, sys

SIZE = 2000.0  # metres, both ways

ID = sys.argv[1] if len(sys.argv) > 1 else ''
PLACE = re.fullmatch(r'p(\d{7})_(\d{8})', ID)
if not PLACE:
    sys.exit(f'give the map id, such as p3546287_13964143 (got {ID!r})')

_lat, _lon = int(PLACE[1]) / 1e5, int(PLACE[2]) / 1e5
_M_LAT = 110920.0
_M_LON = 111320.0 * math.cos(math.radians(_lat))
S, N = _lat - SIZE / 2 / _M_LAT, _lat + SIZE / 2 / _M_LAT
W, E = _lon - SIZE / 2 / _M_LON, _lon + SIZE / 2 / _M_LON

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(_ROOT, 'public', 'maps', ID)

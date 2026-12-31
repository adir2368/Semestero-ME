"""Writes campus_map_data.js: the shapes of buildings, roads and gardens on the Technion campus.

The shapes come from OpenStreetMap, through the free Overture Maps release (license ODbL: keep the credit on the map).
Names, faculties and which building is which are in campus_map.js. Run this only to refresh the shapes:
    pip install pyarrow shapely
    python scripts/build_campus_map.py 2026-12-16.0   (Node has to be installed too: it reads the list in campus_map.js)
It stops when a building of campus_map.js is missing, and prints each building's position to compare with the list there.
"""
import json, math, os, subprocess, sys
import pyarrow.compute as pc, pyarrow.dataset as ds, shapely
from pyarrow import fs

RELEASE = sys.argv[1] if len(sys.argv) > 1 else '2026-12-16.0'
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
WEST, EAST, SOUTH, NORTH = 35.0138, 35.0310, 32.7715, 32.7822
ORIGIN = (35.0243, 32.7768)  # x and y in the file are half metres from here, y down
X, Y = 2 * 111320 * math.cos(math.radians(ORIGIN[1])), -2 * 110900
FOOT = ('footway', 'steps', 'path', 'pedestrian', 'cycleway')

s3 = fs.S3FileSystem(anonymous=True, region='us-west-2', proxy_options=os.environ.get('HTTPS_PROXY') or None)
area = shapely.box(WEST, SOUTH, EAST, NORTH)


def load(theme, kind):
    data = ds.dataset(f'overturemaps-us-west-2/release/{RELEASE}/theme={theme}/type={kind}/', filesystem=s3, format='parquet')
    near = (pc.field('bbox', 'xmin') < EAST) & (pc.field('bbox', 'xmax') > WEST) & (pc.field('bbox', 'ymin') < NORTH) & (pc.field('bbox', 'ymax') > SOUTH)
    columns = [c for c in ('names', 'class', 'subtype', 'geometry') if c in data.schema.names]
    return [(((r.get('names') or {}).get('primary') or ''), r.get('class'), r.get('subtype'), shapely.from_wkb(r['geometry']))
            for r in data.to_table(filter=near, columns=columns).to_pylist()]


def line(points, closed):
    """A path that starts at a point and then says how far each next point is."""
    grid = [(round((x - ORIGIN[0]) * X), round((y - ORIGIN[1]) * Y)) for x, y in points]
    grid = [p for i, p in enumerate(grid) if not i or p != grid[i - 1]]
    if closed: grid = grid[:-1]
    if len(grid) < (3 if closed else 2): return ''
    steps = ' '.join(f'{b[0] - a[0]} {b[1] - a[1]}' for a, b in zip(grid, grid[1:]))
    return f'M{grid[0][0]} {grid[0][1]}l{steps}'.replace(' -', '-') + ('z' if closed else '')


def shape(geometry, tolerance=0.000004):
    parts = getattr(geometry.simplify(tolerance), 'geoms', None) or [geometry.simplify(tolerance)]
    return ''.join(line(ring.coords, True) for p in parts if p.geom_type == 'Polygon' for ring in (p.exterior, *p.interiors))


places = json.loads(subprocess.run(['node', '-e', "global.window={};global.document={addEventListener(){}};require('./campus_map.js');const{BUILDINGS,MORE}=window.CampusMap;console.log(JSON.stringify([...BUILDINGS,...MORE].filter(b=>b.osm)))"],
                               cwd=ROOT, capture_output=True, check=True, encoding='utf8').stdout)
def wanted(area):
    """The names in OpenStreetMap, and the points inside shapes without a name, with the place each belongs to."""
    names, points = {}, []
    for p in places:
        if bool(p.get('area')) != area: continue
        for item in ([p['osm']] if isinstance(p['osm'], str) or isinstance(p['osm'][0], float) else p['osm']):
            if isinstance(item, str): names[item] = p['id']
            else: points.append((shapely.Point(item[1], item[0]), p['id']))
    return names, points


(names, points), (grounds, spots_on_grounds) = wanted(False), wanted(True)
land = load('base', 'land_use')
campus = next(g for name, _, _, g in land if name == 'הטכניון - מכון טכנולוגי לישראל').buffer(0.0002)

buildings, found, used, other = load('buildings', 'building'), {}, set(), ''
for name, _, _, geometry in buildings:
    key = names.get(name) or next((i for at, i in points if geometry.contains(at)), None)
    if key:
        used |= {name} | {at for at, _ in points if geometry.contains(at)}; found[key] = found.get(key, '') + shape(geometry); spot = geometry.representative_point()
        print(f'{key}: {spot.y:.5f}, {spot.x:.5f}')
    elif geometry.intersects(campus): other += shape(geometry)
areas = {}
for name, kind, _, geometry in land:
    inside = [(at, i) for at, i in spots_on_grounds if kind == 'recreation_ground' and geometry.contains(at)]
    key = grounds.get(name) or (inside[0][1] if inside else None)
    if key:
        if key in areas: sys.exit(f'Two shapes for {key}')
        areas[key] = shape(geometry); used |= {name} | {at for at, _ in inside}
missing = (set(names) | set(grounds) | {at for at, _ in points + spots_on_grounds}) - used
if missing: sys.exit(f'Not found: {missing}')

roads = {'roads': '', 'paths': ''}
for _, kind, subtype, geometry in load('transportation', 'segment'):
    if subtype != 'road': continue
    geometry = geometry.intersection(campus if kind in FOOT else area).simplify(0.000008)
    for part in getattr(geometry, 'geoms', [geometry]):
        if part.geom_type == 'LineString': roads['paths' if kind in FOOT else 'roads'] += line(part.coords, False)
gardens = ''.join(shape(g.intersection(area)) for name, kind, _, g in land if name not in grounds and g.intersects(campus) and kind in ('park', 'garden', 'grass') and g.geom_type.endswith('Polygon'))

# Parking lots of 800 square metres or more, without the small ones along the roads
spots = [g.representative_point() for _, kind, _, g in load('base', 'infrastructure')
         if kind == 'parking' and g.geom_type.endswith('Polygon') and g.area * X * -Y / 4 >= 800 and campus.contains(g.representative_point())]
parking = sorted([round(p.y, 5), round(p.x, 5)] for p in spots)

data = {'buildings': dict(sorted(found.items())), 'areas': dict(sorted(areas.items())), 'parking': parking, 'other': other, **roads, 'gardens': gardens}
with open(os.path.join(ROOT, 'campus_map_data.js'), 'w', encoding='utf8', newline='\n') as f:
    f.write('// Shapes for campus_map.js, written by scripts/build_campus_map.py. Do not edit by hand.\n'
            f'// (c) OpenStreetMap contributors, license ODbL, through Overture Maps {RELEASE}. One unit is half a metre.\n'
            'window.CAMPUS_MAP_SHAPES = ' + json.dumps(data, ensure_ascii=False, indent=0).replace('[\n', '[').replace(',\n3', ', 3').replace('\n]', ']') + ';\n')

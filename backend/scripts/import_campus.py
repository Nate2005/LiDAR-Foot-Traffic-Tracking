#!/usr/bin/env python3
"""Load the campus path graph and building list into the database.

Safe to run again: rows that already exist (matched by name) are left unchanged.
Nodes become intersections ('node-<id>') and lines become pathway segments
('edge-<from>-<to>').
"""
import argparse
import json
import os
import sqlite3
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
SEED_DIR = os.path.join(SCRIPT_DIR, '..', 'seed')
sys.path.insert(0, os.path.join(SCRIPT_DIR, '..', 'src'))

from database import CampusDB, DEFAULT_DB_PATH, line_length_m


def import_graph(db, features):
    """Insert intersections, pathways and their links. Return counts of new rows."""
    counts = {'intersections': 0, 'pathways': 0, 'links': 0}
    node_ids = {}
    for feature in features:
        if feature['geometry']['type'] != 'Point':
            continue
        node = feature['properties']['node_id']
        node_ids[node], created = db.get_or_create(
            'Intersection', intersection_name=f'node-{node}',
            boundary=json.dumps(feature['geometry']))
        counts['intersections'] += created
    for feature in features:
        if feature['geometry']['type'] != 'LineString':
            continue
        properties = feature['properties']
        # The full graph uses from/to; smaller_walkways.geojson uses start_node/end_node
        start = properties.get('from', properties.get('start_node'))
        end = properties.get('to', properties.get('end_node'))
        # smaller_walkways.geojson has no Point features: make the intersection
        # from the line's first/last position
        coords = feature['geometry']['coordinates']
        for node, position in ((start, coords[0]), (end, coords[-1])):
            if node not in node_ids:
                node_ids[node], created = db.get_or_create(
                    'Intersection', intersection_name=f'node-{node}',
                    boundary=json.dumps({'type': 'Point', 'coordinates': position}))
                counts['intersections'] += created
        length = properties.get('weight_m')
        if length is None:
            length = line_length_m(feature['geometry'])
        # Access flags are unknown: riders/vehicles stay NULL, ADA defaults to false
        pathway_id, created = db.get_or_create(
            'PathwaySegment', pathway_name=f'edge-{start}-{end}',
            boundary=json.dumps(feature['geometry']), length_m=length)
        counts['pathways'] += created
        for node in (start, end):
            counts['links'] += db.link_pathway_intersection(pathway_id, node_ids[node])
    return counts


def import_buildings(db, buildings):
    """Insert buildings that have a code. Return (new row count, skipped names)."""
    created_count, skipped = 0, []
    for building in buildings:
        if not building['code']:
            skipped.append(building['name'])
            continue
        outline = building.get('outline')
        _, created = db.get_or_create(
            'Building', building_name=building['name'], alt_name=building.get('alt_name'),
            building_code=building['code'],
            outline=json.dumps(outline) if outline else None)
        created_count += created
    return created_count, skipped


def _load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    # MVP: default to the small walkway set. The full graph is still in seed/:
    # pass --graph seed/campus_graph_connected.geojson to use it.
    parser.add_argument('--graph', default=os.path.join(SEED_DIR, 'smaller_walkways.geojson'),
                        help='path graph GeoJSON (default: the one in backend/seed/)')
    parser.add_argument('--buildings', default=os.path.join(SEED_DIR, 'unr_buildings.json'),
                        help='JSON from scrape_buildings.py (default: the one in backend/seed/)')
    parser.add_argument('--db', default=DEFAULT_DB_PATH, help='database made by create_db.py')
    args = parser.parse_args()

    try:
        features = _load(args.graph)['features']
        buildings = _load(args.buildings)
        with CampusDB.open(args.db) as db, db.transaction():
            counts = import_graph(db, features)
            new_buildings, skipped = import_buildings(db, buildings)
    except FileNotFoundError as e:
        print(f"Error: {e}")
        sys.exit(1)
    except sqlite3.Error as e:
        print(f"An error occurred, nothing was saved: {e}")
        sys.exit(1)

    print(f"New rows: {counts['intersections']} intersections, {counts['pathways']} pathways, "
          f"{counts['links']} links, {new_buildings} buildings.")
    if skipped:
        print(f"Skipped (no building code): {', '.join(skipped)}")


if __name__ == "__main__":
    main()

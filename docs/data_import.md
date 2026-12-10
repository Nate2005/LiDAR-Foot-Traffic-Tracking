# Campus data import

Walking paths and buildings are shared through the files in `backend/seed/`. Each machine builds its own `backend/data/campus_traffic.db` from them; the database file is never committed.

## Getting the database

From the `backend/` folder, this creates the database and loads the seed files if it is missing, then starts the API (on the server, the `capstone` service runs the same script):

```bash
scripts/run_backend.sh
```

### After a schema change

- **New tables only:** no rebuild needed. `scripts/run_backend.sh` (or `.venv/bin/python scripts/upgrade_db.py` on its own) adds them to the existing database and keeps its rows. On the server, `sudo systemctl restart capstone` does it.
- **Changed tables, or changed seed files:** rebuild. This moves the old database to `backend/archive/`; the next `run_backend.sh` (or service restart) builds a new one.

  ```bash
  bash scripts/archive_db.sh
  ```

> **Rebuilding drops everything added through the API.** Sensors and traffic readings are not in the seed files, so a rebuilt database has none. They are still in the archived file; on the server, export what you need first (e.g. `GET /sensors/{id}/readings?format=csv&limit=100000`).

Changes made through the API stay in your local database. A correction everyone should get belongs in the seed files.

## Seed files

| File | Contents |
|---|---|
| `smaller_walkways.geojson` | Small set of walkway lines (MVP default; intersections come from line ends) |
| `campus_graph_connected.geojson` | Full path graph: nodes and lines (load with `--graph seed/campus_graph_connected.geojson`) |
| `unr_buildings.json` | Building list: names, codes and outlines |

The default graph and the building list are loaded by `scripts/import_campus.py`.

## Loading a different graph or building list

`import_campus.py` loads the seed files by default; point it at other files with:

```bash
.venv/bin/python scripts/import_campus.py --graph path/to/graph.geojson --buildings path/to/buildings.json --db data/campus_traffic.db
```

Load into a new, empty database (archive the old one and run `scripts/create_db.py` first). Loading into a database that already has a graph mixes the two: rows with the same name (e.g. `node-5`) are treated as the same, and the old rows stay.

The graph file must be a GeoJSON `FeatureCollection` with positions as `[longitude, latitude]` (WGS84):

| Feature | Required properties | Becomes |
|---|---|---|
| `Point` | `node_id` | Intersection `node-<node_id>` |
| `LineString` | `from`, `to`: the `node_id`s at its two ends. Optional `weight_m`: length in metres | Pathway `edge-<from>-<to>`, linked to both intersections |

- The line's full geometry is stored as the pathway's `boundary` (it may have any number of bend points). If `weight_m` is missing, the length is calculated along the line.
- Other geometry types (e.g. `MultiLineString`) are skipped without a warning. Other properties are ignored.
- A missing property, or a line whose `from`/`to` has no matching point, stops the import with a Python error; nothing is saved.
- A file of points alone gives intersections but no pathways, so no traffic per walkway and no routing.

## What gets loaded

- Buildings come from `unr_buildings.json`. `building_name` and `building_code` are from the [UNR building directory](https://www.unr.edu/building-directory); `alt_name` is another spelling the building is known by, when there is one.
- Outlines come from OpenStreetMap (© OpenStreetMap contributors, ODbL).
- Buildings without a code are skipped.
- Path nodes are stored as intersections named `node-<id>`; lines as pathways named `edge-<from>-<to>`, with `length_m` taken from the graph file.
- `allow_riders` and `allow_vehicles` are left empty (unknown). `ada_accessible` is `false` until verified.
- Running the import again adds only missing rows; it does not update existing ones.

## Names and IDs

The API addresses rows by `intersection_id` and `pathway_id` (e.g. `/intersections/2`, `/traffic/pathways/1`). These are numbered 1, 2, 3… in load order and **do not match the GeoJSON `node_id`s**: `node-2` may be intersection 1. They can also change when the database is rebuilt.

The names (`node-<node_id>`, `edge-<from>-<to>`) come straight from the graph file and stay the same across rebuilds, so use them to match database rows to GeoJSON features or to store references outside the database.

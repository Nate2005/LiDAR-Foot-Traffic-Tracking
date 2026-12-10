# Backend API

FastAPI app in `backend/src/api/main.py`. See the [main README](../README.md#backend) for how to run it. Interactive docs are at <http://127.0.0.1:8000/docs> when it is running.

## Buildings

A building looks like:

```json
{
  "building_id": 1,
  "building_name": "Scrugham Engineering and Mines",
  "alt_name": "Scrugham Engineering/Mines",
  "building_code": "SEM",
  "outline": {"type": "Polygon", "coordinates": [[[-119.8163, 39.5399], [-119.8158, 39.5399], [-119.8158, 39.5403], [-119.8163, 39.5403], [-119.8163, 39.5399]]]}
}
```

- `building_name`: full name, unique.
- `alt_name`: optional second name, included in search; `"alt_name": null` in a `PATCH` clears it.
- `building_code`: short code, unique.
- `outline`: optional GeoJSON `Polygon` or `MultiPolygon` (RFC 7946), with positions as `[longitude, latitude]`. Each ring must have at least 4 positions and end where it starts.

| Method | Path | Does | Errors |
|---|---|---|---|
| `GET` | `/buildings` | List all buildings | |
| `GET` | `/buildings?q=sem` | Search by either name or code (case-insensitive, partial match; exact code matches first) | |
| `GET` | `/buildings/{id}` | Get one building | `404` |
| `POST` | `/buildings` | Create a building (`building_name` and `building_code` required) | `409` duplicate name/code, `422` invalid body |
| `PATCH` | `/buildings/{id}` | Change only the fields sent; `"outline": null` clears the outline | `404`, `409`, `422` |
| `DELETE` | `/buildings/{id}` | Delete a building | `404` |

## Pathways

A pathway segment is an edge in the routing graph:

```json
{
  "pathway_id": 1,
  "pathway_name": "Quad north walk",
  "boundary": {"type": "LineString", "coordinates": [[-119.8163, 39.5399], [-119.8158, 39.5403]]},
  "length_m": 61.9,
  "allow_riders": true,
  "allow_vehicles": false,
  "ada_accessible": true
}
```

- `pathway_name`: unique.
- `boundary`: optional GeoJSON `LineString`, `MultiLineString`, `Polygon` or `MultiPolygon`.
- `length_m`: length in metres. If a `boundary` is sent without it, it is calculated from a `LineString` or `MultiLineString` (otherwise `null`).
- `allow_riders`, `allow_vehicles`, `ada_accessible`: default `false` on create. In a `PATCH`, `null` leaves them as they are.

| Method | Path | Does | Errors |
|---|---|---|---|
| `GET` | `/pathways` | List all pathways. Filter with `?ada_accessible=true`, `?allow_riders=true`, `?allow_vehicles=false` (combinable) | |
| `GET` | `/pathways/{id}` | Get one pathway | `404` |
| `POST` | `/pathways` | Create a pathway (`pathway_name` required) | `409` duplicate name, `422` |
| `PATCH` | `/pathways/{id}` | Change only the fields sent; `"boundary": null` clears it | `404`, `409`, `422` |
| `DELETE` | `/pathways/{id}` | Delete a pathway and its intersection links | `404`, `409` a sensor is attached |

## Intersections

An intersection is a node in the routing graph:

```json
{
  "intersection_id": 1,
  "intersection_name": "quad-north",
  "name": "North end of the Quad",
  "boundary": {"type": "Point", "coordinates": [-119.8163, 39.5399]}
}
```

- `intersection_name`: unique key. `name`: optional display name.
- `boundary`: optional GeoJSON `Point`, `Polygon` or `MultiPolygon`.

| Method | Path | Does | Errors |
|---|---|---|---|
| `GET` | `/intersections` | List all intersections | |
| `GET` | `/intersections/{id}` | Get one intersection | `404` |
| `POST` | `/intersections` | Create an intersection (`intersection_name` required) | `409` duplicate name, `422` |
| `PATCH` | `/intersections/{id}` | Change only the fields sent | `404`, `409`, `422` |
| `DELETE` | `/intersections/{id}` | Delete an intersection, its links **and its TrafficEvent history** | `404`, `409` a sensor is attached |

## Pathway–intersection links

| Method | Path | Does | Errors |
|---|---|---|---|
| `GET` | `/pathways/{id}/intersections` | Intersections at the ends of a pathway | `404` pathway |
| `GET` | `/intersections/{id}/pathways` | Pathways meeting at an intersection | `404` intersection |
| `PUT` | `/pathways/{pid}/intersections/{iid}` | Link them (`204`; linking twice is fine) | `404` either missing |
| `DELETE` | `/pathways/{pid}/intersections/{iid}` | Remove the link | `404` no such link |

## Sensors

A sensor watches exactly one pathway (walkway) or one intersection (node):

```json
{"sensor_id": 1, "sensor_name": "quad-north-1", "status": "online", "pathway_id": 4, "intersection_id": null}
```

- `sensor_name`: unique. `status`: optional free text (`"online"`, `"maintenance"`, ...).
- Set exactly one of `pathway_id` and `intersection_id`. In a `PATCH`, setting one clears the other, so a sensor can be moved in one request.

| Method | Path | Does | Errors |
|---|---|---|---|
| `GET` | `/sensors` | List sensors. Filter with `?pathway_id=4` or `?intersection_id=2` | |
| `GET` | `/sensors/{id}` | Get one sensor | `404` |
| `POST` | `/sensors` | Create a sensor | `409` duplicate name, `422` both/neither location or location does not exist |
| `PATCH` | `/sensors/{id}` | Change only the fields sent | `404`, `409`, `422` |
| `DELETE` | `/sensors/{id}` | Delete a sensor **and all its readings** | `404` |

## Traffic readings

A reading is how many people a sensor counted at a moment in time:

```json
{"reading_id": 12, "sensor_id": 1, "timestamp": "2026-12-08T19:25:32.631588Z", "people_count": 7.0}
```

- Times are UTC, ISO 8601. A time sent without a timezone is taken as UTC; one with an offset (`-08:00`) is converted.
- `people_count` must be `>= 0`; it may be fractional if a device averages.

| Method | Path | Does | Errors |
|---|---|---|---|
| `POST` | `/sensors/{id}/readings` | Upload a JSON list of 1–10,000 readings (`timestamp` optional, defaults to now). All or nothing | `404` sensor, `422` |
| `GET` | `/sensors/{id}/readings` | Download a sensor's readings | `404`, `422` |
| `GET` | `/pathways/{id}/readings` | Readings from every sensor currently on the pathway | `404`, `422` |
| `GET` | `/intersections/{id}/readings` | Readings from every sensor currently at the intersection | `404`, `422` |
| `DELETE` | `/sensors/{id}/readings` | Delete a sensor's readings in `[start, end)`; **all of them** if neither is given. Returns `{"deleted": n}` | `404`, `422` |
| `GET` | `/readings/{id}` | Get one reading | `404` |
| `PATCH` | `/readings/{id}` | Correct `timestamp` and/or `people_count`; `null` leaves a field as it is | `404`, `422` |
| `DELETE` | `/readings/{id}` | Delete one reading | `404` |

The three download endpoints take:

- `start`, `end`: only readings in `[start, end)`. `422` if `start` is not before `end`.
- `order`: `asc` (default) or `desc`. `?order=desc&limit=1` gives the latest reading.
- `limit`: at most this many rows (default 1000, max 100,000).
- `format`: `json` (default) or `csv`, which downloads a file with columns `reading_id,sensor_id,timestamp,people_count`.

## Traffic status (for polling)

The current traffic level of a pathway or intersection, worked out from its sensors' newest readings:

```json
{"pathway_id": 4, "level": "moderate", "people_count": 7.0, "sensors": 2, "reporting_sensors": 1, "updated_at": "2026-12-08T19:25:32.631588Z"}
```

- Only readings from the last `max_age_s` seconds count (query parameter, default 300). A location with no sensor reporting in that time is `unknown`.
- `people_count` is the highest current count among the location's sensors (sensors on one walkway mostly see the same people, so they are not added).
- `level`: `low` below 5 people, `moderate` from 5, `high` from 15. The thresholds and default `max_age_s` are set by `TrafficSettings` in `backend/src/api/traffic.py`, passed to `create_app`.
- Responses carry `Cache-Control: no-store`.

| Method | Path | Does | Errors |
|---|---|---|---|
| `GET` | `/traffic/pathways` | Status of every pathway that has a sensor. Pathways not listed have no sensor: treat them as `unknown` | |
| `GET` | `/traffic/pathways/{id}` | Status of one pathway (`unknown` with `sensors: 0` if it has none) | `404` |
| `GET` | `/traffic/intersections` | Status of every intersection that has a sensor | |
| `GET` | `/traffic/intersections/{id}` | Status of one intersection | `404` |

Polling from the frontend: request `/api/traffic/pathways` (and `/api/traffic/intersections` if needed) every 15–60 seconds and colour pathways by `level`. One request covers the whole map.

Traffic examples:

```bash
curl -X POST http://127.0.0.1:8000/sensors -H 'Content-Type: application/json' \
  -d '{"sensor_name": "quad-north-1", "pathway_id": 1}'

curl -X POST http://127.0.0.1:8000/sensors/1/readings -H 'Content-Type: application/json' \
  -d '[{"timestamp": "2026-12-08T19:00:00Z", "people_count": 3}, {"people_count": 7}]'

curl 'http://127.0.0.1:8000/sensors/1/readings?start=2026-12-08T00:00:00Z&format=csv' -o readings.csv

curl http://127.0.0.1:8000/traffic/pathways
```

Building examples with curl (or use `/docs`):

```bash
curl -X POST http://127.0.0.1:8000/buildings \
  -H 'Content-Type: application/json' \
  -d '{"building_name": "Davidson Mathematics and Science Center", "building_code": "DMSC"}'

curl 'http://127.0.0.1:8000/buildings?q=davidson'

# Use the building_id returned by the POST above (2 if you ran the seed script)
curl -X PATCH http://127.0.0.1:8000/buildings/2 \
  -H 'Content-Type: application/json' \
  -d '{"outline": {"type": "Polygon", "coordinates": [[[-119.8163, 39.5399], [-119.8158, 39.5399], [-119.8158, 39.5403], [-119.8163, 39.5403], [-119.8163, 39.5399]]]}}'

curl -X DELETE http://127.0.0.1:8000/buildings/2
```

From the frontend (served behind nginx):

```js
const buildings = await (await fetch("/api/buildings?q=" + encodeURIComponent(text))).json();
```

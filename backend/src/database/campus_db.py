import os
import sqlite3
from collections import namedtuple
from contextlib import contextmanager

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
DEFAULT_DB_PATH = os.path.join(REPO_ROOT, 'data', 'campus_traffic.db')
SCHEMA_PATH = os.path.join(os.path.dirname(__file__), 'schema.sql')

Table = namedtuple('Table', ['name_column', 'id_column', 'columns'])

# Table and column names are interpolated into SQL, so only these are accepted
TABLES = {
    'Building': Table('building_name', 'building_id',
<<<<<<< HEAD
                      ('building_name', 'building_code', 'outline')),
    'PathwaySegment': Table('pathway_name', 'pathway_id',
                            ('pathway_name', 'boundary', 'allow_riders', 'allow_vehicles',
                             'ada_accessible')),
=======
                      ('building_name', 'alt_name', 'building_code', 'outline')),
    'PathwaySegment': Table('pathway_name', 'pathway_id',
                            ('pathway_name', 'boundary', 'length_m', 'allow_riders',
                             'allow_vehicles', 'ada_accessible')),
>>>>>>> origin/main
    'Intersection': Table('intersection_name', 'intersection_id',
                          ('intersection_name', 'name', 'boundary')),
    'SensorNode': Table('sensor_name', 'sensor_id',
                        ('sensor_name', 'status', 'pathway_id', 'intersection_id')),
    'SpatialGridScan': Table('scan_name', 'scan_id',
                             ('scan_name', 'sensor_id', 'timestamp', 'grid_data')),
    'TrafficEvent': Table('event_name', 'event_id',
                          ('event_name', 'intersection_id', 'start_time', 'end_time',
                           'average_density', 'peak_density', 'peak_event_duration')),
    # Readings have no name column; look them up by reading_id
    'TrafficReading': Table(None, 'reading_id', ('sensor_id', 'timestamp', 'people_count')),
}

# Where a sensor can be attached, for the traffic reading queries
SENSOR_LOCATIONS = ('pathway_id', 'intersection_id')


def _table(table):
    if table not in TABLES:
        raise ValueError(f"Unknown table '{table}'")
    return TABLES[table]


def _check_columns(table, columns):
    unknown = set(columns) - set(_table(table).columns)
    if unknown:
        raise ValueError(f"Unknown column(s) for {table}: {', '.join(sorted(unknown))}")


class CampusDB:
    """Wrapper around the campus traffic SQLite database.

    Build one with CampusDB.open() for an existing database, or 
    CampusDB.in_memory() for an in memory database.

    This object does not close itself when it goes out of scope. Use inside 
    a `with` block:

        with CampusDB.open() as db:
            db.find('Intersection')

    If you can't use `with`, call db.close() yourself, e.g. in try/finally.
    """

    def __init__(self, conn):
        """Wrap an open sqlite3 connection.

        Args:
            conn: An open sqlite3.Connection. CampusDB takes ownership of it.
        """
        conn.isolation_level = None
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        self.conn = conn

    @classmethod
    def open(cls, path=DEFAULT_DB_PATH):
        """Open an existing database; raises FileNotFoundError if it is missing.

        Args:
            path: Path to the SQLite file (default DB path if omitted).
        """
        if path != ':memory:' and not os.path.exists(path):
            raise FileNotFoundError(
                f"No database found at {path}. Run backend/scripts/create_db.py first."
            )
        return cls(sqlite3.connect(path))

    @classmethod
    def in_memory(cls, schema_path=SCHEMA_PATH):
        """Build a new in-memory database (intended for tests).

        Args:
            schema_path: SQL file to run on the new database (default project schema).
        """
        conn = sqlite3.connect(':memory:')
        with open(schema_path) as f:
            conn.executescript(f.read())
        return cls(conn)

    def close(self):
        """Close the database connection."""
        self.conn.close()

    def __enter__(self) -> "CampusDB":
        return self

    def __exit__(self, *exc):
        self.close()

    @contextmanager
    def transaction(self):
        """Context manager running its block atomically. Rolls back on error."""
        if self.conn.in_transaction:
            yield
            return
        # IMMEDIATE takes the write lock up front so ID assignment can't race
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            yield
        except BaseException:
            self.conn.rollback()
            raise
        self.conn.commit()

    def get_by_id(self, table, row_id):
        """Return one row as a dict, or None if not found.

        Args:
            table: Table name to query.
            row_id: Serial ID value of the row.
        """
        spec = _table(table)
        row = self.conn.execute(
            f"SELECT * FROM {table} WHERE {spec.id_column} = ?", (row_id,)
        ).fetchone()
        return dict(row) if row else None

    def get_by_name(self, table, name):
        """Return the row with the given name as a dict, or None if not found.

        Args:
            table: Table name to query.
            name: Value to match against the table's name column.
        """
        spec = _table(table)
        if spec.name_column is None:
            raise ValueError(f"{table} has no name column")
        row = self.conn.execute(
            f"SELECT * FROM {table} WHERE {spec.name_column} = ?", (name,)
        ).fetchone()
        return dict(row) if row else None

    def find(self, table, **filters):
        """Return a list of row dicts matching all filters (every row if none given).

        Args:
            table: Table name to query.
            **filters: column=value pairs that rows must match.
        """
        spec = _table(table)
        _check_columns(table, filters)
        where = ' AND '.join(f"{column} = ?" for column in filters) or '1'
        rows = self.conn.execute(
            f"SELECT * FROM {table} WHERE {where} ORDER BY {spec.id_column}",
            tuple(filters.values()),
        )
        return [dict(row) for row in rows]

    def create(self, table, **values):
        """Insert a row and return its newly assigned ID.

        Args:
            table: Table to insert into.
            **values: column=value pairs for the new row (ID is assigned automatically).
        """
        spec = _table(table)
        _check_columns(table, values)
        with self.transaction():
            row = {spec.id_column: self._next_id(table), **values}
            columns = ', '.join(row)
            placeholders = ', '.join('?' for _ in row)
            self.conn.execute(
                f"INSERT INTO {table} ({columns}) VALUES ({placeholders})",
                tuple(row.values()),
            )
        return row[spec.id_column]

    def get_or_create(self, table, **values):
        """Return (id, created) for the row with the given name, creating it if absent.

        Args:
            table: Table to search and insert into.
            **values: column=value pairs; must include the name column, used for lookup.
        """
        spec = _table(table)
        with self.transaction():
            existing = self.get_by_name(table, values[spec.name_column])
            if existing:
                return existing[spec.id_column], False
            return self.create(table, **values), True

    def update(self, table, row_id, **values):
        """Update columns on one row. Return True if a row was changed.

        Args:
            table: Table containing the row.
            row_id: Primary key value of the row to update.
            **values: column=value pairs to set.
        """
        spec = _table(table)
        _check_columns(table, values)
        if not values:
            return False
        assignments = ', '.join(f"{column} = ?" for column in values)
        with self.transaction():
            cursor = self.conn.execute(
                f"UPDATE {table} SET {assignments} WHERE {spec.id_column} = ?",
                (*values.values(), row_id),
            )
        return cursor.rowcount > 0

    def delete(self, table, row_id):
        """Delete one row. Return True if a row was removed.

        Args:
            table: Table containing the row.
            row_id: Primary key value of the row to delete.
        """
        spec = _table(table)
        with self.transaction():
            cursor = self.conn.execute(
                f"DELETE FROM {table} WHERE {spec.id_column} = ?", (row_id,)
            )
        return cursor.rowcount > 0

    def link_pathway_intersection(self, pathway_id, intersection_id):
        """Link a pathway to an intersection. Return True if newly linked.

        Args:
            pathway_id: ID of the pathway segment.
            intersection_id: ID of the intersection.
        """
        with self.transaction():
            cursor = self.conn.execute(
                "INSERT OR IGNORE INTO Pathway_Intersection (pathway_id, intersection_id) "
                "VALUES (?, ?)",
                (pathway_id, intersection_id),
            )
        return cursor.rowcount > 0

    def unlink_pathway_intersection(self, pathway_id, intersection_id):
        """Remove a pathway-intersection link. Return True if one existed.

        Args:
            pathway_id: ID of the pathway segment.
            intersection_id: ID of the intersection.
        """
        with self.transaction():
            cursor = self.conn.execute(
                "DELETE FROM Pathway_Intersection "
                "WHERE pathway_id = ? AND intersection_id = ?",
                (pathway_id, intersection_id),
            )
        return cursor.rowcount > 0

    def intersections_for_pathway(self, pathway_id):
        """Return all intersections (as dicts) linked to a pathway.

        Args:
            pathway_id: ID of the pathway segment.
        """
        rows = self.conn.execute(
            "SELECT i.* FROM Intersection i "
            "JOIN Pathway_Intersection wi ON wi.intersection_id = i.intersection_id "
            "WHERE wi.pathway_id = ? ORDER BY i.intersection_id",
            (pathway_id,),
        )
        return [dict(row) for row in rows]

    def pathways_for_intersection(self, intersection_id):
        """Return all pathway segments (as dicts) linked to an intersection.

        Args:
            intersection_id: ID of the intersection.
        """
        rows = self.conn.execute(
            "SELECT w.* FROM PathwaySegment w "
            "JOIN Pathway_Intersection wi ON wi.pathway_id = w.pathway_id "
            "WHERE wi.intersection_id = ? ORDER BY w.pathway_id",
            (intersection_id,),
        )
        return [dict(row) for row in rows]

    def pathway_edges(self, ada_only=False):
        """Return pathway segments with their linked intersection IDs, for building
        the routing graph (intersections are nodes, pathways are edges).

        Each dict is a PathwaySegment row plus 'intersection_ids', a sorted list.
        A pathway with no linked intersections has an empty list.

        Args:
            ada_only: If True, leave out segments that are not ADA accessible
                (stairs or other non-ADA-compliant features).
        """
        where = "WHERE w.ada_accessible = 1" if ada_only else ""
        rows = self.conn.execute(
            "SELECT w.*, wi.intersection_id AS linked_intersection FROM PathwaySegment w "
            "LEFT JOIN Pathway_Intersection wi ON wi.pathway_id = w.pathway_id "
            f"{where} ORDER BY w.pathway_id, wi.intersection_id"
        )
        edges = {}
        for row in rows:
            row = dict(row)
            linked = row.pop('linked_intersection')
            edge = edges.setdefault(row['pathway_id'], {**row, 'intersection_ids': []})
            if linked is not None:
                edge['intersection_ids'].append(linked)
        return list(edges.values())

    # --- Traffic readings ---
    # Timestamps are compared as text, so callers must pass them in the stored
    # format described in schema.sql.

    def add_readings(self, sensor_id, readings):
        """Insert readings for one sensor atomically and return their new IDs.

        Args:
            sensor_id: ID of the sensor that took the readings.
            readings: Iterable of (timestamp, people_count) pairs.
        """
        ids = []
        with self.transaction():
            for timestamp, people_count in readings:
                cursor = self.conn.execute(
                    "INSERT INTO TrafficReading (sensor_id, timestamp, people_count) "
                    "VALUES (?, ?, ?)",
                    (sensor_id, timestamp, people_count),
                )
                ids.append(cursor.lastrowid)
        return ids

    def find_readings(self, sensor_id=None, pathway_id=None, intersection_id=None,
                      start=None, end=None, limit=None, newest_first=False):
        """Return readings as dicts ordered by time, filtered by any of the arguments.

        pathway_id and intersection_id select the readings of every sensor
        currently attached there.

        Args:
            sensor_id: Only readings from this sensor.
            pathway_id: Only readings from sensors on this pathway.
            intersection_id: Only readings from sensors at this intersection.
            start: Only readings at or after this timestamp.
            end: Only readings before this timestamp.
            limit: Return at most this many rows.
            newest_first: Order newest first instead of oldest first.
        """
        conditions, params = [], []
        for column, value in (('r.sensor_id', sensor_id), ('s.pathway_id', pathway_id),
                              ('s.intersection_id', intersection_id)):
            if value is not None:
                conditions.append(f"{column} = ?")
                params.append(value)
        if start is not None:
            conditions.append("r.timestamp >= ?")
            params.append(start)
        if end is not None:
            conditions.append("r.timestamp < ?")
            params.append(end)
        where = ' AND '.join(conditions) or '1'
        direction = 'DESC' if newest_first else 'ASC'
        query = (
            "SELECT r.* FROM TrafficReading r "
            "JOIN SensorNode s ON s.sensor_id = r.sensor_id "
            f"WHERE {where} ORDER BY r.timestamp {direction}, r.reading_id {direction}"
        )
        if limit is not None:
            query += " LIMIT ?"
            params.append(limit)
        return [dict(row) for row in self.conn.execute(query, params)]

    def delete_readings(self, sensor_id, start=None, end=None):
        """Delete a sensor's readings, optionally only within [start, end).
        Return how many were removed.

        Args:
            sensor_id: ID of the sensor.
            start: Only delete readings at or after this timestamp.
            end: Only delete readings before this timestamp.
        """
        conditions, params = ["sensor_id = ?"], [sensor_id]
        if start is not None:
            conditions.append("timestamp >= ?")
            params.append(start)
        if end is not None:
            conditions.append("timestamp < ?")
            params.append(end)
        with self.transaction():
            cursor = self.conn.execute(
                f"DELETE FROM TrafficReading WHERE {' AND '.join(conditions)}", params)
        return cursor.rowcount

    def latest_readings(self, location, since, location_id=None):
        """Return the newest reading of each sensor attached to a pathway or an
        intersection, ignoring readings older than `since`.

        Each dict has sensor_id, location_id, timestamp and people_count; the
        last two are None for a sensor with no reading since `since`.

        Args:
            location: 'pathway_id' or 'intersection_id'.
            since: Earliest timestamp to count as current.
            location_id: Only sensors at this pathway or intersection.
        """
        if location not in SENSOR_LOCATIONS:
            raise ValueError(f"Unknown sensor location '{location}'")
        params = [since]
        where = f"s.{location} IS NOT NULL"
        if location_id is not None:
            where += f" AND s.{location} = ?"
            params.append(location_id)
        rows = self.conn.execute(
            f"SELECT s.sensor_id, s.{location} AS location_id, "
            "       r.timestamp, r.people_count "
            "FROM SensorNode s "
            "LEFT JOIN TrafficReading r ON r.reading_id = ("
            "    SELECT reading_id FROM TrafficReading "
            "    WHERE sensor_id = s.sensor_id AND timestamp >= ? "
            "    ORDER BY timestamp DESC, reading_id DESC LIMIT 1) "
            f"WHERE {where} ORDER BY location_id, s.sensor_id",
            params,
        )
        return [dict(row) for row in rows]

    def search_buildings(self, text):
<<<<<<< HEAD
        """Return buildings whose full name or building code contains `text`,
        ignoring case, best matches first.

        Ranking: exact code match, then name or code starting with `text`,
=======
        """Return buildings whose name, alternate name or building code contains
        `text`, ignoring case, best matches first.

        Ranking: exact code match, then a name or code starting with `text`,
>>>>>>> origin/main
        then any other match; ties are broken by building_id.

        Args:
            text: Search text, e.g. 'sem' or 'davidson'. Taken literally, so
                '%' and '_' are not wildcards.
        """
        escaped = text.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_')
        contains, prefix = f"%{escaped}%", f"{escaped}%"
        rows = self.conn.execute(
            "SELECT * FROM Building "
            "WHERE building_name LIKE :contains ESCAPE '\\' "
<<<<<<< HEAD
            "   OR building_code LIKE :contains ESCAPE '\\' "
            "ORDER BY building_code = :text COLLATE NOCASE DESC, "
            "         (building_name LIKE :prefix ESCAPE '\\' "
=======
            "   OR alt_name LIKE :contains ESCAPE '\\' "
            "   OR building_code LIKE :contains ESCAPE '\\' "
            "ORDER BY building_code = :text COLLATE NOCASE DESC, "
            "         (building_name LIKE :prefix ESCAPE '\\' "
            "          OR COALESCE(alt_name, '') LIKE :prefix ESCAPE '\\' "
>>>>>>> origin/main
            "          OR building_code LIKE :prefix ESCAPE '\\') DESC, "
            "         building_id",
            {'text': text, 'contains': contains, 'prefix': prefix},
        )
        return [dict(row) for row in rows]

    def _next_id(self, table):
        # SQLite does not auto-increment SERIAL columns, so IDs are assigned here.
        id_column = _table(table).id_column
        query = f"SELECT COALESCE(MAX({id_column}), 0) + 1 FROM {table}"
        return self.conn.execute(query).fetchone()[0]

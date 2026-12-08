"""Check whether an existing database still matches schema.sql."""
import sqlite3
from contextlib import closing

from .campus_db import SCHEMA_PATH


def _columns(conn):
    tables = [row[0] for row in conn.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table'")]
    return {(table, row[1]) for table in tables
            for row in conn.execute(f"PRAGMA table_info({table})")}


def missing_columns(db_path, schema_path=SCHEMA_PATH):
    """Return sorted 'Table.column' names in the schema but not in the database.

    The database is opened read-only.

    Args:
        db_path: Existing SQLite file to check.
        schema_path: SQL file describing the expected tables.
    """
    with closing(sqlite3.connect(':memory:')) as expected:
        with open(schema_path) as f:
            expected.executescript(f.read())
        wanted = _columns(expected)
    with closing(sqlite3.connect(f'file:{db_path}?mode=ro', uri=True)) as actual:
        present = _columns(actual)
    return sorted(f'{table}.{column}' for table, column in wanted - present)

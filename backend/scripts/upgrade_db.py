#!/usr/bin/env python3
"""Add tables that are new in schema.sql to an existing database, keeping its data.

Exits with status 1 if the database is missing columns in existing tables, which
needs the database archived and rebuilt (see docs/data_import.md).
"""
import argparse
import os
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(SCRIPT_DIR, '..', 'src'))

from database import DEFAULT_DB_PATH, add_missing_tables, missing_columns


def upgrade(db_path):
    """Upgrade the database at db_path; return the process exit status."""
    if not os.path.exists(db_path):
        print(f"Error: no database at {db_path}. Run scripts/create_db.py first.")
        return 1
    for table in add_missing_tables(db_path):
        print(f"Added table {table} to {db_path}.")
    missing = missing_columns(db_path)
    if missing:
        print(f"Error: the database is older than the schema (missing: {', '.join(missing)}).\n"
              "Back up anything you need, run 'bash scripts/archive_db.sh', then run again.")
        return 1
    return 0


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--db', default=DEFAULT_DB_PATH, help='SQLite file to upgrade')
    sys.exit(upgrade(parser.parse_args().db))

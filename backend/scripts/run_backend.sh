#!/usr/bin/env bash
# Set up and start the backend (Linux). Run from anywhere.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

if [ ! -d .venv ]; then
    python3 -m venv .venv
fi
source .venv/bin/activate

pip install -q --upgrade pip
pip install -q --group dev

if [ ! -f data/campus_traffic.db ]; then
    python scripts/create_db.py
    # Remove the new database if loading fails, so the next run starts over
    python scripts/import_campus.py || { rm -f data/campus_traffic.db; exit 1; }
fi

exec uvicorn api.main:app --app-dir src

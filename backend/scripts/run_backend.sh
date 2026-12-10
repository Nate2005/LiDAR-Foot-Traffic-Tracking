#!/usr/bin/env bash
# Set up and start the backend (Linux). Run from anywhere, as the user that
# runs the API (not root). The server's systemd service runs this too (see
# deploy/systemd/capstone.service).
#
#   scripts/run_backend.sh [--prod] [uvicorn options...]
#
#   --prod      install only what the API needs (no test tools); for the server
#   anything else is passed to uvicorn, e.g. --reload or --port 8001
#
# Before starting the API it:
#   1. Creates backend/.venv (or rebuilds it if it is broken).
#   2. Installs the dependencies from pyproject.toml, skipping the install when
#      nothing changed since the last run (so restarts stay fast).
#   3. Creates the database if it is missing, or adds any tables an older
#      database lacks. The database is never deleted.
set -euo pipefail

GROUP=dev
CHECK_IMPORTS='import fastapi, pydantic, uvicorn, pytest'
if [ "${1:-}" = --prod ]; then
    GROUP=app
    CHECK_IMPORTS='import fastapi, pydantic, uvicorn'
    shift
fi

if [ "$(id -u)" -eq 0 ]; then
    echo "Error: run as the user that runs the API, not as root." >&2
    exit 1
fi

cd "$(dirname "${BASH_SOURCE[0]}")/.."

PYTHON=${PYTHON:-python3}
VENV=.venv
STAMP="$VENV/.deps-installed"

if ! command -v "$PYTHON" >/dev/null; then
    echo "Error: $PYTHON not found. Install Python 3.12 or newer." >&2
    exit 1
fi
if ! "$PYTHON" -c 'import sys; sys.exit(sys.version_info < (3, 12))'; then
    echo "Error: Python 3.12 or newer is required ($("$PYTHON" --version) found)." >&2
    echo "Point PYTHON at a newer one, e.g. PYTHON=python3.13 $0" >&2
    exit 1
fi

# A venv whose python is missing or no longer runs (e.g. it was copied from
# another machine, system Python was upgraded, or creation failed half way)
# is rebuilt.
if [ -d "$VENV" ] && ! "$VENV/bin/python" -c '' 2>/dev/null; then
    echo "Virtual environment in $VENV is broken; recreating it."
    rm -rf "$VENV"
fi
if [ ! -d "$VENV" ]; then
    echo "Creating virtual environment in $VENV..."
    if ! "$PYTHON" -m venv "$VENV"; then
        rm -rf "$VENV"
        echo "Error: could not create the virtual environment." >&2
        echo "On Debian/Ubuntu/Raspberry Pi OS install the venv package first: sudo apt install python3-venv" >&2
        exit 1
    fi
fi
PY="$VENV/bin/python"

# Reinstall when pyproject.toml or the group changes, or a package went missing
deps_hash="$GROUP $(sha256sum pyproject.toml | cut -d' ' -f1)"
if [ "$(cat "$STAMP" 2>/dev/null)" != "$deps_hash" ] \
        || ! "$PY" -c "$CHECK_IMPORTS" 2>/dev/null; then
    echo "Installing backend dependencies ($GROUP)..."
    rm -f "$STAMP"
    # --group needs pip >= 25.1
    "$PY" -m pip install -q --upgrade pip
    "$PY" -m pip install -q --group "$GROUP"
    echo "$deps_hash" > "$STAMP"
fi

if [ ! -f data/campus_traffic.db ]; then
    "$PY" scripts/create_db.py
    # Remove the new database if loading fails, so the next run starts over
    "$PY" scripts/import_campus.py || { rm -f data/campus_traffic.db; exit 1; }
else
    "$PY" scripts/upgrade_db.py
fi

exec "$VENV/bin/uvicorn" api.main:app --app-dir src "$@"

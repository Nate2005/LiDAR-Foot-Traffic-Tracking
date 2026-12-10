import hmac
import os
import sqlite3
import struct
import time
from fastapi import FastAPI, Depends, Header, HTTPException
from pydantic import BaseModel

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

DB_PATH = '/data/app.db'
INGEST_KEY = os.environ.get('INGEST_KEY')

POINT_FMT = struct.Struct('<HHB')
MAX_BODY = 64 * 1024

import hmac
import os
import sqlite3
import struct
import time
from fastapi import FastAPI, Depends, Header, HTTPException, Request

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

DB_PATH = '/data/app.db'
INGEST_KEY = os.environ.get('INGEST_KEY')

POINT_FMT = struct.Struct('<HHB')   # angle_cd, dist_mm, rev
MAX_BODY = 64 * 1024

def init_db():
    conn = sqlite3.connect(DB_PATH)
    conn.executescript('''
        CREATE TABLE IF NOT EXISTS scans (
            scan_id TEXT PRIMARY KEY,
            sensor  TEXT NOT NULL,
            start   REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS scan_points (
            id          INTEGER PRIMARY KEY,
            scan_id     TEXT NOT NULL,
            chunk       INTEGER NOT NULL,
            seq         INTEGER NOT NULL,
            sensor      TEXT NOT NULL,
            time        REAL NOT NULL,
            distance_mm INTEGER NOT NULL,
            angle_deg   REAL NOT NULL,
            UNIQUE (scan_id, chunk, seq)
        );
        CREATE INDEX IF NOT EXISTS idx_points_time ON scan_points (time);
        CREATE INDEX IF NOT EXISTS idx_points_scan ON scan_points (scan_id);
    ''')
    conn.commit()
    conn.close()


init_db()

# Opens connection to SQLite database.
def getdb():
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    try:
        yield conn
    finally:
        conn.close()

def check_key(key: str):
    if not INGEST_KEY or not hmac.compare_digest(key.encode(), INGEST_KEY.encode()):
        raise HTTPException(status_code=401, detail='Invalid API Key')

# Endpoint for ESP32 readings. Listens for POST request from ESP32, then inserts into db.
@app.post('/', status_code=201)
async def ingest_scan(
    request: Request,
    x_api_key: str = Header(default=''),
    x_sensor: str = Header(),
    x_scan_id: str = Header(),
    x_chunk: int = Header(),
    x_revs: int = Header(),
    x_duration_ms: int = Header(),
    x_elapsed_ms: int = Header(),
    db: sqlite3.Connection = Depends(getdb),
):
    check_key(x_api_key)

    body = await request.body()
    if len(body) > MAX_BODY or len(body) % POINT_FMT.size != 0:
        raise HTTPException(status_code=400, detail='Bad body size')
    if x_revs < 1 or x_duration_ms < 1:
        raise HTTPException(status_code=400, detail='Bad scan header')

    db.execute(
        'INSERT OR IGNORE INTO scans (scan_id, sensor, start) VALUES (?, ?, ?)',
        (x_scan_id, x_sensor, time.time() - x_elapsed_ms / 1000)
    )
    start = db.execute('SELECT start FROM scans WHERE scan_id = ?', (x_scan_id,)).fetchone()[0]

    period = (x_duration_ms / 1000) / x_revs
    rows = []
    for seq, (angle_cd, dist_mm, rev) in enumerate(POINT_FMT.iter_unpack(body)):
        angle = angle_cd / 100
        t = start + (rev + angle / 360) * period
        rows.append((x_scan_id, x_chunk, seq, x_sensor, t, dist_mm, angle))

    db.executemany(
        'INSERT OR IGNORE INTO scan_points '
        '(scan_id, chunk, seq, sensor, time, distance_mm, angle_deg) '
        'VALUES (?, ?, ?, ?, ?, ?, ?)',
        rows
    )
    db.commit()
    return {"ok": True, "points": len(rows)}

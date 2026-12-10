import sqlite3

import pytest
from fastapi.testclient import TestClient

from ingest import listener

KEY = 'secret-key'
GOOD = {'sensor': 's1', 'value': 1.5}


@pytest.fixture
def db_file(tmp_path, monkeypatch):
    path = tmp_path / 'app.db'
    with sqlite3.connect(path) as conn:
        conn.execute('CREATE TABLE readings (id INTEGER PRIMARY KEY, sensor TEXT NOT NULL, '
                     'value REAL NOT NULL, time TEXT NOT NULL DEFAULT (datetime(\'now\')))')
    monkeypatch.setattr(listener, 'DB_PATH', str(path))
    monkeypatch.setattr(listener, 'INGEST_KEY', KEY)
    return str(path)


@pytest.fixture
def client(db_file):
    return TestClient(listener.app)


def count(path):
    with sqlite3.connect(path) as conn:
        return conn.execute('SELECT COUNT(*) FROM readings').fetchone()[0]


def test_real_database_connection_is_used(client, db_file):
    response = client.post('/', json=GOOD, headers={'api-key': KEY})
    assert response.status_code == 201
    assert response.json() == {'ok': True}
    assert count(db_file) == 1


def test_wrong_key_is_rejected_and_nothing_is_stored(client, db_file):
    response = client.post('/', json=GOOD, headers={'api-key': 'nope'})
    assert response.status_code == 401
    assert count(db_file) == 0


def test_missing_key_is_rejected(client, db_file):
    assert client.post('/', json=GOOD).status_code == 401
    assert count(db_file) == 0


def test_server_without_configured_key_rejects_everything(client, db_file, monkeypatch):
    monkeypatch.setattr(listener, 'INGEST_KEY', None)
    assert client.post('/', json=GOOD, headers={'api-key': ''}).status_code == 401
    assert count(db_file) == 0


@pytest.mark.parametrize('body', [
    {'sensor': 's1'},
    {'value': 1.0},
    {'sensor': 's1', 'value': 'not-a-number'},
    {},
])
def test_invalid_body_is_422(client, db_file, body):
    assert client.post('/', json=body, headers={'api-key': KEY}).status_code == 422
    assert count(db_file) == 0


def test_only_post_is_allowed(client):
    assert client.get('/').status_code == 405


def test_api_docs_are_not_exposed(client):
    assert client.get('/docs').status_code == 404
    assert client.get('/openapi.json').status_code == 404

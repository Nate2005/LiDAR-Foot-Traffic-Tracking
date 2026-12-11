import importlib.util
import sqlite3
from pathlib import Path

import pytest

from database import CampusDB, SCHEMA_PATH

SCRIPTS = Path(__file__).resolve().parents[2] / 'scripts'


def load_script(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / f'{name}.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def create_db(tmp_path, monkeypatch):
    module = load_script('create_db')
    monkeypatch.setattr(module, 'DATA_DIR', str(tmp_path / 'data'))
    monkeypatch.setattr(module, 'DB_PATH', str(tmp_path / 'data' / 'campus.db'))
    return module


@pytest.fixture
def seed_db():
    return load_script('seed_db')


def table_names(path):
    with sqlite3.connect(path) as conn:
        return {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}


# --- create_db ---

def test_create_db_builds_every_table(create_db, capsys):
    create_db.setup_database()
    names = table_names(create_db.DB_PATH)
    assert {'Building', 'PathwaySegment', 'Intersection', 'Pathway_Intersection',
            'SensorNode', 'SpatialGridScan', 'TrafficEvent'} <= names
    assert 'applied successfully' in capsys.readouterr().out


def test_create_db_refuses_to_overwrite(create_db, capsys):
    create_db.setup_database()
    with pytest.raises(SystemExit) as exit_info:
        create_db.setup_database()
    assert exit_info.value.code == 1
    assert 'already exists' in capsys.readouterr().out


def test_create_db_reports_missing_schema(create_db, monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(create_db, 'SCHEMA_PATH', str(tmp_path / 'missing.sql'))
    with pytest.raises(SystemExit) as exit_info:
        create_db.setup_database()
    assert exit_info.value.code == 1
    assert 'Schema file not found' in capsys.readouterr().out


def test_create_db_reports_bad_sql(create_db, monkeypatch, tmp_path, capsys):
    bad = tmp_path / 'bad.sql'
    bad.write_text('THIS IS NOT SQL;')
    monkeypatch.setattr(create_db, 'SCHEMA_PATH', str(bad))
    with pytest.raises(SystemExit) as exit_info:
        create_db.setup_database()
    assert exit_info.value.code == 1
    assert 'An error occurred' in capsys.readouterr().out


# --- seed_db ---

def test_seed_inserts_every_table_once(seed_db):
    with CampusDB.in_memory() as db:
        first = seed_db.seed(db)
        assert all(created for _, _, created in first)
        assert {t for t, _, _ in first} == {
            'Building', 'PathwaySegment', 'Intersection', 'Pathway_Intersection',
            'SensorNode', 'SpatialGridScan', 'TrafficEvent'}
        second = seed_db.seed(db)
        assert not any(created for _, _, created in second)
        assert len(db.find('Building')) == 1


def test_seed_creates_an_ada_pathway_linked_to_an_intersection(seed_db):
    with CampusDB.in_memory() as db:
        seed_db.seed(db)
        edges = db.pathway_edges(ada_only=True)
        assert len(edges) == 1
        assert edges[0]['pathway_name'] == 'TEST_pathway'
        assert len(edges[0]['intersection_ids']) == 1


def test_seed_main_writes_to_the_database(seed_db, tmp_path, monkeypatch, capsys):
    path = tmp_path / 'campus.db'
    with open(SCHEMA_PATH) as f, sqlite3.connect(path) as conn:
        conn.executescript(f.read())
    monkeypatch.setattr(seed_db, 'DEFAULT_DB_PATH', str(path))
    seed_db.main()
    assert 'Seeding complete.' in capsys.readouterr().out
    with CampusDB.open(str(path)) as db:
        assert db.get_by_name('Building', 'TEST_building') is not None
    seed_db.main()
    assert 'already exists, skipping' in capsys.readouterr().out


def test_seed_main_exits_when_database_is_missing(seed_db, tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(seed_db, 'DEFAULT_DB_PATH', str(tmp_path / 'nope.db'))
    with pytest.raises(SystemExit) as exit_info:
        seed_db.main()
    assert exit_info.value.code == 1
    assert 'No database found' in capsys.readouterr().out

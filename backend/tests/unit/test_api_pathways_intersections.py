import sqlite3

import pytest
from fastapi.testclient import TestClient

from api import create_app
from database import SCHEMA_PATH

LINE = {'type': 'LineString', 'coordinates': [[-119.81, 39.54], [-119.82, 39.55]]}
POINT = {'type': 'Point', 'coordinates': [-119.81, 39.54]}


@pytest.fixture
def client(tmp_path):
    path = tmp_path / 'campus.db'
    with open(SCHEMA_PATH) as f, sqlite3.connect(path) as conn:
        conn.executescript(f.read())
    with TestClient(create_app(db_path=str(path))) as c:
        yield c


def make_pathway(client, name='Quad walk', **extra):
    response = client.post('/pathways', json={'pathway_name': name, 'boundary': LINE, **extra})
    assert response.status_code == 201, response.text
    return response.json()


def make_intersection(client, key='quad-north', **extra):
    response = client.post('/intersections', json={'intersection_name': key, **extra})
    assert response.status_code == 201, response.text
    return response.json()


# --- pathways ---

def test_pathway_defaults_and_roundtrip(client):
    created = make_pathway(client)
    assert created['pathway_id'] == 1
    assert created['ada_accessible'] is False
    assert created['boundary'] == LINE
    assert client.get('/pathways/1').json() == created


def test_pathway_list_filters(client):
    make_pathway(client, 'ramp', ada_accessible=True, allow_riders=True)
    make_pathway(client, 'stairs')
    make_pathway(client, 'road', allow_vehicles=True)

    def names(**params):
        return [p['pathway_name'] for p in client.get('/pathways', params=params).json()]

    assert names() == ['ramp', 'stairs', 'road']
    assert names(ada_accessible='true') == ['ramp']
    assert names(ada_accessible='false') == ['stairs', 'road']
    assert names(allow_riders='true') == ['ramp']
    assert names(allow_vehicles='true') == ['road']


def test_pathway_not_found(client):
    assert client.get('/pathways/99').status_code == 404
    assert client.patch('/pathways/99', json={'pathway_name': 'x'}).status_code == 404
    assert client.delete('/pathways/99').status_code == 404


def test_pathway_duplicate_name_is_409(client):
    make_pathway(client, 'same')
    response = client.post('/pathways', json={'pathway_name': 'same'})
    assert response.status_code == 409
    assert response.json()['detail'] == 'pathway_name already exists'


def test_pathway_patch_updates_only_given_fields(client):
    make_pathway(client, 'walk', allow_riders=True)
    response = client.patch('/pathways/1', json={'ada_accessible': True})
    assert response.status_code == 200
    body = response.json()
    assert body['ada_accessible'] is True
    assert body['allow_riders'] is True
    assert body['pathway_name'] == 'walk'


def test_pathway_patch_null_on_required_field_leaves_it_unchanged(client):
    make_pathway(client, 'walk', ada_accessible=True)
    body = client.patch('/pathways/1', json={'ada_accessible': None}).json()
    assert body['ada_accessible'] is True


def test_pathway_delete(client):
    make_pathway(client)
    assert client.delete('/pathways/1').status_code == 204
    assert client.get('/pathways/1').status_code == 404


@pytest.mark.parametrize('boundary', [
    {'type': 'LineString', 'coordinates': [[0, 0]]},
    {'type': 'Circle', 'coordinates': [[0, 0], [1, 1]]},
    {'type': 'Polygon', 'coordinates': [[[0, 0], [1, 0], [1, 1], [0, 1], [5, 5]]]},
])
def test_pathway_invalid_boundary_is_422(client, boundary):
    response = client.post('/pathways', json={'pathway_name': 'bad', 'boundary': boundary})
    assert response.status_code == 422


# --- intersections ---

def test_intersection_roundtrip_and_list(client):
    created = make_intersection(client, 'quad-north', name='North end', boundary=POINT)
    assert created == {'intersection_id': 1, 'intersection_name': 'quad-north',
                       'name': 'North end', 'boundary': POINT}
    make_intersection(client, 'quad-south')
    assert [i['intersection_name'] for i in client.get('/intersections').json()] == [
        'quad-north', 'quad-south']
    assert client.get('/intersections/1').json() == created


def test_intersection_not_found_and_duplicate(client):
    assert client.get('/intersections/9').status_code == 404
    assert client.patch('/intersections/9', json={'name': 'x'}).status_code == 404
    assert client.delete('/intersections/9').status_code == 404
    make_intersection(client, 'dup')
    response = client.post('/intersections', json={'intersection_name': 'dup'})
    assert response.status_code == 409
    assert response.json()['detail'] == 'intersection_name already exists'


def test_intersection_patch_and_delete(client):
    make_intersection(client, 'a')
    body = client.patch('/intersections/1', json={'name': 'Renamed'}).json()
    assert body['name'] == 'Renamed'
    assert body['intersection_name'] == 'a'
    assert client.delete('/intersections/1').status_code == 204
    assert client.get('/intersections/1').status_code == 404


# --- links ---

def test_link_and_navigate_both_directions(client):
    make_pathway(client, 'walk')
    make_intersection(client, 'a')
    make_intersection(client, 'b')
    assert client.put('/pathways/1/intersections/1').status_code == 204
    assert client.put('/pathways/1/intersections/2').status_code == 204

    linked = client.get('/pathways/1/intersections').json()
    assert [i['intersection_name'] for i in linked] == ['a', 'b']
    back = client.get('/intersections/2/pathways').json()
    assert [p['pathway_name'] for p in back] == ['walk']


def test_link_twice_is_not_an_error(client):
    make_pathway(client)
    make_intersection(client)
    assert client.put('/pathways/1/intersections/1').status_code == 204
    assert client.put('/pathways/1/intersections/1').status_code == 204
    assert len(client.get('/pathways/1/intersections').json()) == 1


def test_link_missing_rows_is_404(client):
    make_pathway(client)
    make_intersection(client)
    assert client.put('/pathways/9/intersections/1').status_code == 404
    assert client.put('/pathways/1/intersections/9').status_code == 404
    assert client.get('/pathways/9/intersections').status_code == 404
    assert client.get('/intersections/9/pathways').status_code == 404


def test_unlink(client):
    make_pathway(client)
    make_intersection(client)
    client.put('/pathways/1/intersections/1')
    assert client.delete('/pathways/1/intersections/1').status_code == 204
    assert client.get('/pathways/1/intersections').json() == []
    assert client.delete('/pathways/1/intersections/1').status_code == 404


def test_deleting_an_intersection_removes_its_links(client):
    make_pathway(client)
    make_intersection(client, 'a')
    make_intersection(client, 'b')
    client.put('/pathways/1/intersections/1')
    client.put('/pathways/1/intersections/2')
    client.delete('/intersections/1')
    assert [i['intersection_name'] for i in client.get('/pathways/1/intersections').json()] == ['b']

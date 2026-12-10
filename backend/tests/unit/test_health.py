from fastapi.testclient import TestClient

from api import create_app


def test_health_ok_without_database(tmp_path):
    client = TestClient(create_app(str(tmp_path / 'missing.db')))
    response = client.get('/health')
    assert response.status_code == 200
    assert response.json() == {'status': 'ok'}

import pytest
from fastapi.testclient import TestClient

from app import db
from app.main import create_app

DAY = 86_400_000
NOW = 1_760_000_000_000  # fixed "today" so every test is deterministic


@pytest.fixture
def conn(tmp_path):
    c = db.connect(str(tmp_path / "t.db"))
    db.init_db(c)
    yield c
    c.close()


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(str(tmp_path / "api.db")))

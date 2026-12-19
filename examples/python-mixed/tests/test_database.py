from app.db import query_user


def test_query_user():
    assert query_user(1) == {"id": 1}

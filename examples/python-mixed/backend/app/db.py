from app.models import load_user


def query_user(user_id):
    return load_user(user_id)

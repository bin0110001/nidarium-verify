# Python and mixed-language example

This example is a small mixed repository. It has a Python backend with a
pytest test, a Node frontend with a node test, and an explicit mapping from
template changes to the frontend test.

Copy the files in this directory to the root of a Git repository, commit them,
and run Verify from the repository root:

```sh
nidarium-verify plan --working-tree
nidarium-verify doctor
nidarium-verify run --working-tree
```

The example uses the package directly or an installed `nidarium-verify`
command. Python and pytest are needed to execute the backend test. Node is
needed to execute the frontend test. `plan` and `explain` work without pytest;
if no Python interpreter is found, the backend expands conservatively.

Try these changes:

- Change `backend/app/models.py` or `backend/app/db.py`; the Python AST graph
  selects `tests/test_database.py`.
- Change `webapp/static/app.js`; the Node import graph selects
  `tests/app-ui-test.js`.
- Change `webapp/templates/index.html`; the explicit mapping selects
  `tests/app-ui-test.js`.

The `python_roots` value `backend` lets `from app.db import query_user` resolve
to `backend/app/db.py`. The configuration records no release policy. Review the
globs and add mappings for cross-layer templates, assets and shared fixtures
that your project uses.

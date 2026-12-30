import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {hasPython, makeRepo} from './helpers.js';

const exampleRoot = fileURLToPath(new URL('../../examples/python-mixed', import.meta.url));

function loadExample(dir = exampleRoot, files = {}) {
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) loadExample(full, files);
    else files[path.relative(exampleRoot, full).split(path.sep).join('/')] = fs.readFileSync(full, 'utf8');
  }
  return files;
}

test('mixed-language example plans Python, Node and mapped template changes', (t) => {
  const repo = makeRepo(t, loadExample());

  repo.write({'webapp/templates/index.html': '<h1>Accounts</h1>\n'});
  let result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  let plan = JSON.parse(result.stdout);
  let ui = plan.selection.tests.find((entry) => entry.path === 'tests/app-ui-test.js');
  assert.ok(ui, 'template change should select the frontend test');
  assert.ok(ui.reasons.some((reason) => reason.rule === 'explicit-mapping'));
  repo.commit('template change');

  repo.write({'webapp/static/app.js': 'export const label = (name) => `User: ${name}`;\n'});
  result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  plan = JSON.parse(result.stdout);
  ui = plan.selection.tests.find((entry) => entry.path === 'tests/app-ui-test.js');
  assert.ok(ui, 'static source change should select the frontend test');
  assert.ok(ui.reasons.some((reason) => reason.rule === 'direct-dependency'));
  repo.commit('static change');

  repo.write({'backend/app/models.py': 'def load_user(user_id):\n    return {"id": user_id, "active": True}\n'});
  result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  plan = JSON.parse(result.stdout);
  const py = plan.selection.tests.find((entry) => entry.path === 'tests/test_database.py');
  assert.ok(py, 'Python model change should select the backend test');
  if (hasPython()) {
    assert.ok(py.reasons.some((reason) => ['direct-dependency', 'transitive-dependency'].includes(reason.rule)));
  } else {
    assert.ok(py.reasons.some((reason) => reason.rule === 'fallback-unknown-dependency'));
  }
});

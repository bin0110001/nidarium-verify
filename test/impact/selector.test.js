import test from 'node:test';
import assert from 'node:assert/strict';
import {
  config,
  hasPython,
  makeRepo,
  nodeConfig,
  passingTest
} from './helpers.js';

function plan(repo, args = []) {
  const result = repo.run(['plan', '--format', 'json', ...args]);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function selected(planResult) {
  return planResult.selection.tests.map((entry) => entry.path);
}

function nodeFiles(extra = {}) {
  return {
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': 'export const value = 2;\n',
    'src/a.js': "import {value} from './util.js';\nexport const a = value;\n",
    'src/b.js': "import {a} from './a.js';\nexport const b = a;\n",
    'tests/util.test.js': passingTest('util'),
    'tests/a.test.js': "import test from 'node:test';\nimport {a} from '../src/a.js';\ntest('a', () => {});\n",
    'tests/b.test.js': "import test from 'node:test';\nimport {b} from '../src/b.js';\ntest('b', () => {});\n",
    'tests/other.test.js': "import test from 'node:test';\ntest('other', () => {});\n",
    ...extra
  };
}

test('A shared utility change selects direct and transitive dependents', (t) => {
  const repo = makeRepo(t, nodeFiles());
  repo.write({'src/util.js': 'export const value = 3;\n'});
  const result = plan(repo);
  assert.deepEqual(selected(result).sort(), ['tests/a.test.js', 'tests/b.test.js', 'tests/util.test.js']);
  assert.ok(result.selection.tests.find((entry) => entry.path === 'tests/util.test.js').reasons.some((reason) => reason.rule === 'direct-dependency'));
  assert.ok(result.selection.tests.find((entry) => entry.path === 'tests/b.test.js').reasons.some((reason) => reason.rule === 'transitive-dependency'));
  assert.equal(result.selection.excluded_count, 1);
});

test('A changed test file is selected without running unrelated tests', (t) => {
  const repo = makeRepo(t, nodeFiles());
  repo.write({'tests/a.test.js': "import test from 'node:test';\ntest('a changed', () => {});\n"});
  const result = plan(repo);
  assert.deepEqual(selected(result), ['tests/a.test.js']);
  assert.equal(result.selection.tests[0].reasons[0].rule, 'changed-test');
});

test('Circular dependencies terminate and still reach the test', (t) => {
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/a.js': "import {b} from './b.js';\nexport const a = 1;\n",
    'src/b.js': "import {a} from './a.js';\nexport const b = 2;\n",
    'tests/a.test.js': "import test from 'node:test';\nimport {a} from '../src/a.js';\ntest('a', () => {});\n"
  });
  repo.write({'src/b.js': "import {a} from './a.js';\nexport const b = 3;\n"});
  const result = plan(repo);
  assert.deepEqual(selected(result), ['tests/a.test.js']);
});

test('Naming convention alone does not exclude the rest of the component', (t) => {
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n',
    'src/other.js': 'export const other = 1;\n',
    'tests/util.test.js': "import test from 'node:test';\ntest('name only', () => {});\n",
    'tests/other.test.js': "import test from 'node:test';\ntest('other', () => {});\n"
  });
  repo.write({'src/util.js': 'export const value = 2;\n'});
  const result = plan(repo);
  assert.ok(result.selection.tests.find((entry) => entry.path === 'tests/util.test.js').reasons.some((reason) => reason.rule === 'naming-convention'));
  assert.ok(selected(result).includes('tests/other.test.js'));
  assert.ok(result.selection.fallbacks.some((fallback) => fallback.rule === 'fallback-no-dependents'));
});

test('A new source with no dependents expands to its component', (t) => {
  const repo = makeRepo(t, nodeFiles());
  repo.write({'src/new.js': 'export const fresh = true;\n'});
  const result = plan(repo);
  assert.equal(result.selection.tests.length, 4);
  assert.ok(result.selection.fallbacks.some((fallback) => fallback.rule === 'fallback-no-dependents'));
});

test('A new test file is selected as a changed test', (t) => {
  const repo = makeRepo(t, nodeFiles());
  repo.write({'tests/new.test.js': "import test from 'node:test';\ntest('new', () => {});\n"});
  const result = plan(repo);
  assert.deepEqual(selected(result), ['tests/new.test.js']);
});

test('Deleted and renamed files expand to the owning component', (t) => {
  const repo = makeRepo(t, nodeFiles());
  repo.git('rm', '-q', 'src/util.js');
  let result = plan(repo);
  assert.ok(result.selection.fallbacks.some((fallback) => fallback.rule === 'fallback-deleted-source'));
  assert.deepEqual(selected(result).sort(), ['tests/a.test.js', 'tests/b.test.js', 'tests/other.test.js', 'tests/util.test.js']);
  repo.git('reset', '-q', '--hard');
  repo.git('mv', 'src/a.js', 'src/core.js');
  result = plan(repo);
  assert.equal(result.changes[0].status, 'R');
  assert.equal(result.changes[0].old_path, 'src/a.js');
  assert.ok(selected(result).includes('tests/a.test.js'));
});

test('A shared fixture change selects the tests that use it', (t) => {
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(config([
      {id: 'app', adapter: 'node', source: ['src/**'], tests: ['test/*.test.js']}
    ]), null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n',
    'test/fixtures/data.js': 'export const data = 1;\n',
    'test/a.test.js': "import test from 'node:test';\nimport {data} from './fixtures/data.js';\ntest('a', () => {});\n",
    'test/b.test.js': "import test from 'node:test';\ntest('b', () => {});\n"
  });
  repo.write({'test/fixtures/data.js': 'export const data = 2;\n'});
  const result = plan(repo);
  assert.deepEqual(selected(result), ['test/a.test.js']);
});

test('Full-suite triggers, build configuration and unmapped executables fall back to the full suite', (t) => {
  const fullConfig = nodeConfig({full_suite_triggers: ['package-lock.json']});
  const repo = makeRepo(t, {
    ...nodeFiles(),
    'nidarium-verify.json': `${JSON.stringify(fullConfig, null, 2)}\n`,
    'package-lock.json': '{}\n',
    'package.json': '{"name":"fixture"}\n'
  });
  repo.write({'package-lock.json': '{"lockfileVersion":3}\n'});
  let result = plan(repo);
  assert.equal(result.selection.full_suite, true);
  assert.ok(result.selection.triggers.some((trigger) => trigger.pattern === 'package-lock.json'));
  assert.equal(result.selection.selected_count, result.selection.total_count);

  repo.git('checkout', '--', 'package-lock.json');
  repo.write({'package.json': '{"name":"changed"}\n'});
  result = plan(repo);
  assert.ok(result.selection.fallbacks.some((fallback) => fallback.rule === 'fallback-build-config'));

  repo.git('checkout', '--', 'package.json');
  repo.write({'tools/run.js': 'console.log("tool");\n'});
  result = plan(repo);
  assert.ok(result.selection.fallbacks.some((fallback) => fallback.rule === 'fallback-unknown-impact'));
  assert.equal(result.selection.selected_count, result.selection.total_count, 'REQ-AW-VERIFY unknown files widen coverage');
});

test('Documentation-only changes require no tests', (t) => {
  const repo = makeRepo(t, {
    ...nodeFiles(),
    'docs/guide.md': '# Guide\n'
  });
  repo.write({'docs/guide.md': '# Changed guide\n'});
  const result = plan(repo);
  assert.equal(result.selection.selected_count, 0);
  assert.ok(result.selection.notes.some((note) => note.includes('documentation-only')));
});

test('A dynamic changed source expands to the owning component', (t) => {
  const repo = makeRepo(t, nodeFiles({
    'src/util.js': "const name = './x.js';\nrequire(name);\nexport const value = 2;\n"
  }));
  repo.write({'src/util.js': "const name = './x.js';\nrequire(name);\nexport const value = 4;\n"});
  const result = plan(repo);
  assert.ok(result.selection.fallbacks.some((fallback) => fallback.rule === 'fallback-unknown-dependency'));
  assert.ok(selected(result).includes('tests/other.test.js'));
});

test('An unrelated dynamic test does not expand a statically resolvable change', (t) => {
  const repo = makeRepo(t, {
    ...nodeFiles(),
    'tests/dynamic.test.js': "import test from 'node:test';\nconst name = './x.js';\nrequire(name);\ntest('dynamic', () => {});\n"
  });
  repo.write({'src/util.js': 'export const value = 4;\n'});
  const result = plan(repo);
  assert.equal(result.selection.fallbacks.some((fallback) => fallback.rule === 'fallback-unknown-dependency'), false);
  assert.deepEqual(selected(result).sort(), ['tests/a.test.js', 'tests/b.test.js', 'tests/util.test.js']);
});

test('Multiple components keep their test selections separate', (t) => {
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(config([
      {id: 'backend', adapter: 'node', source: ['app/**'], tests: ['tests/*.test.js']},
      {id: 'frontend', adapter: 'node', source: ['web/**'], tests: ['web-tests/*.test.js']}
    ]), null, 2)}\n`,
    'app/api.js': 'export const api = 1;\n',
    'web/app.js': 'export const ui = 1;\n',
    'tests/api.test.js': "import test from 'node:test';\nimport {api} from '../app/api.js';\ntest('api', () => {});\n",
    'web-tests/app.test.js': "import test from 'node:test';\nimport {ui} from '../web/app.js';\ntest('ui', () => {});\n"
  });
  repo.write({'app/api.js': 'export const api = 2;\n'});
  const result = plan(repo);
  assert.deepEqual(selected(result), ['tests/api.test.js']);
  assert.equal(result.selection.total_count, 2);
});

test('Mandatory smoke tests and explicit mappings are part of the union', (t) => {
  const smokeConfig = nodeConfig({selection: {mandatory_smoke: ['tests/other.test.js']}});
  const repo = makeRepo(t, {
    ...nodeFiles(),
    'nidarium-verify.json': `${JSON.stringify(smokeConfig, null, 2)}\n`,
    'templates/page.html': '<h1>one</h1>\n'
  });
  repo.write({
    'src/util.js': 'export const value = 5;\n',
    'templates/page.html': '<h1>two</h1>\n'
  });
  const withMapping = structuredClone(smokeConfig);
  withMapping.mappings = [{changed: ['templates/**'], include: ['tests/b.test.js']}];
  repo.write({'nidarium-verify.json': `${JSON.stringify(withMapping, null, 2)}\n`});
  const result = plan(repo);
  assert.ok(selected(result).includes('tests/other.test.js'));
  assert.ok(selected(result).includes('tests/b.test.js'));
  const mappingReason = result.selection.tests.find((entry) => entry.path === 'tests/b.test.js').reasons.some((reason) => reason.rule === 'explicit-mapping');
  assert.equal(mappingReason, true);
});

test('A component trigger selects the whole owning component', (t) => {
  const triggered = nodeConfig();
  triggered.components[0].triggers = ['src/config/**'];
  const repo = makeRepo(t, {
    ...nodeFiles(),
    'nidarium-verify.json': `${JSON.stringify(triggered, null, 2)}\n`,
    'src/config/settings.js': 'export const settings = 1;\n'
  });
  repo.write({'src/config/settings.js': 'export const settings = 2;\n'});
  const result = plan(repo);
  assert.equal(result.selection.tests.length, result.selection.total_count);
  assert.ok(result.selection.tests[0].reasons.some((reason) => reason.rule === 'component-trigger'));
});

test('Full and smoke modes override affected selection', (t) => {
  const smokeConfig = nodeConfig({selection: {mandatory_smoke: ['tests/other.test.js']}});
  const repo = makeRepo(t, {
    ...nodeFiles(),
    'nidarium-verify.json': `${JSON.stringify(smokeConfig, null, 2)}\n`,
    'docs/guide.md': '# Guide\n'
  });
  repo.write({'docs/guide.md': '# Changed\n'});
  const full = plan(repo, ['--mode', 'full']);
  assert.equal(full.mode, 'full');
  assert.equal(full.selection.selected_count, full.selection.total_count);
  const smoke = plan(repo, ['--mode', 'smoke']);
  assert.deepEqual(selected(smoke), ['tests/other.test.js']);
});

test('Invalid mappings and duplicate test ownership are configuration errors', (t) => {
  const badMapping = nodeConfig({mappings: [{changed: ['src/**'], include: ['tests/missing*.test.js']}]});
  const repo = makeRepo(t, {
    ...nodeFiles(),
    'nidarium-verify.json': `${JSON.stringify(badMapping, null, 2)}\n`
  });
  repo.write({'src/util.js': 'export const value = 6;\n'});
  const result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 4);
  assert.match(JSON.parse(result.stdout).error, /matches no discovered test/);

  const duplicate = config([
    {id: 'one', adapter: 'node', source: ['src/**'], tests: ['tests/*.test.js']},
    {id: 'two', adapter: 'node', source: ['src/**'], tests: ['tests/*.test.js']}
  ]);
  repo.write({'nidarium-verify.json': `${JSON.stringify(duplicate, null, 2)}\n`});
  const overlap = repo.run(['plan', '--format', 'json']);
  assert.equal(overlap.status, 4);
  assert.match(JSON.parse(overlap.stdout).error, /claimed by both/);
});

test('An empty test discovery is reported, not treated as success', (t) => {
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(config([
      {id: 'app', adapter: 'node', source: ['src/**'], tests: ['tests/*.test.js']}
    ]), null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n'
  });
  repo.write({'src/util.js': 'export const value = 2;\n'});
  const result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 2);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'no-tests-discovered');
});

test('Identical inputs produce identical selection decisions', (t) => {
  const repo = makeRepo(t, nodeFiles());
  repo.write({'src/util.js': 'export const value = 7;\n'});
  const withoutTiming = ({timing, ...rest}) => rest;
  const first = JSON.stringify(withoutTiming(plan(repo)));
  const second = JSON.stringify(withoutTiming(plan(repo)));
  assert.equal(first, second);
});

test('Python AST dependencies select pytest files', (t) => {
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(config([
      {id: 'backend', adapter: 'pytest', source: ['app/**'], tests: ['tests/test_*.py']}
    ]), null, 2)}\n`,
    'app/db.py': 'def get():\n    return 1\n',
    'app/service.py': 'from app.db import get\n\ndef load():\n    return get()\n',
    'tests/test_db.py': 'from app.db import get\n\ndef test_value():\n    assert get() == 2\n',
    'tests/test_service.py': 'from app.service import load\n\ndef test_load():\n    assert load() is not None\n'
  });
  repo.write({'app/db.py': 'def get():\n    return 2\n'});
  const result = plan(repo);
  assert.equal(result.graph.python.available, true);
  assert.ok(selected(result).includes('tests/test_db.py'));
  const dbTest = result.selection.tests.find((entry) => entry.path === 'tests/test_db.py');
  assert.ok(dbTest.reasons.some((reason) => reason.rule === 'direct-dependency'));
  if (hasPython()) assert.ok(selected(result).includes('tests/test_service.py'));
});

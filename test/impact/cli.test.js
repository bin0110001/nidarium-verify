import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {runVerification} from '../../shared/scripts/impact/engine.js';
import {
  config,
  makeRepo,
  nodeConfig,
  passingTest
} from './helpers.js';

function plan(repo, args = []) {
  const result = repo.run(['plan', '--format', 'json', ...args]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

function files(extra = {}) {
  return {
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n',
    'src/other.js': 'export const other = 1;\n',
    'tests/util.test.js': passingTest('util'),
    'tests/other.test.js': "import test from 'node:test';\nimport {other} from '../src/other.js';\ntest('other', () => {});\n",
    ...extra
  };
}

test('A passing run records content-bound evidence and an incremental snapshot', (t) => {
  const repo = makeRepo(t, files());
  repo.write({'src/util.js': 'export const value = 2;\n'});
  const run = repo.run(['run', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.schema, 'nidarium-verify-evidence/v1');
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.execution.status, 'passed');
  assert.equal(evidence.workspace.stable, true);
  assert.match(evidence.workspace.content_digest, /^sha256:/);
  assert.ok(fs.existsSync(path.join(repo.root, '.nidarium-verify', 'evidence.json')));
  const snapshot = JSON.parse(fs.readFileSync(path.join(repo.root, '.nidarium-verify', 'snapshot.json'), 'utf8'));
  assert.equal(snapshot.head, evidence.workspace.head);
  assert.equal(snapshot.content_digest, evidence.workspace.content_digest);
});

test('Incremental scope starts from the last successful snapshot and never claims delivery scope', (t) => {
  const repo = makeRepo(t, files());
  assert.equal(repo.run(['plan', '--incremental']).status, 4);
  let run = repo.run(['run', '--working-tree', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr);
  repo.write({'src/util.js': 'export const value = 2;\n'});
  run = repo.run(['run', '--incremental', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).scope.kind, 'incremental');
  repo.write({'src/other.js': 'export const other = 2;\n'});
  const incremental = plan(repo, ['--incremental']);
  assert.equal(incremental.scope.kind, 'incremental');
  assert.equal(incremental.scope.delivery, false);
  assert.deepEqual(incremental.changes.map((change) => change.path), ['src/other.js']);
  assert.deepEqual(incremental.changes[0].ranges, [{start: 1, end: 1}]);
  run = repo.run(['run', '--incremental', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr);
  const settled = plan(repo, ['--incremental']);
  assert.equal(settled.changes.length, 0);
  assert.equal(settled.selection.selected_count, 0);
  repo.write({'src/util.js': 'export const value = 3;\n'});
  const dirtyAgain = plan(repo, ['--incremental']);
  const util = dirtyAgain.changes.find((change) => change.path === 'src/util.js');
  assert.ok(util);
  assert.ok(!('ranges' in util), 'a file already dirty at snapshot time has no ranges');
});

test('Delivery scope includes multiple commits and uncommitted work', (t) => {
  const repo = makeRepo(t, files());
  repo.git('checkout', '-qb', 'feature');
  repo.write({'src/util.js': 'export const value = 2;\n'});
  repo.commit('feature one');
  repo.write({'src/other.js': 'export const other = 2;\n'});
  repo.commit('feature two');
  repo.write({'tests/other.test.js': "import test from 'node:test';\nimport {other} from '../src/other.js';\ntest('other changed', () => {});\n"});
  const delivery = plan(repo, ['--base', 'main']);
  assert.equal(delivery.scope.kind, 'delivery');
  assert.equal(delivery.scope.delivery, true);
  assert.ok(delivery.changes.some((change) => change.path === 'src/util.js'));
  assert.ok(delivery.changes.some((change) => change.path === 'src/other.js'));
  assert.ok(delivery.changes.some((change) => change.path === 'tests/other.test.js'));
  assert.deepEqual(delivery.changes.find((change) => change.path === 'src/other.js').ranges, [{start: 1, end: 1}]);
  assert.ok(delivery.selection.tests.some((entry) => entry.path === 'tests/util.test.js'));
  assert.ok(delivery.selection.tests.some((entry) => entry.path === 'tests/other.test.js'));
});

test('No tests required and failed selected tests have distinct exit codes', (t) => {
  const repo = makeRepo(t, {...files(), 'docs/guide.md': '# Guide\n'});
  repo.write({'docs/guide.md': '# Changed\n'});
  let run = repo.run(['run', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).verification_status, 'no-tests-required');

  repo.git('checkout', '--', 'docs/guide.md');
  const snapshotFile = path.join(repo.root, '.nidarium-verify', 'snapshot.json');
  const previousSnapshot = fs.existsSync(snapshotFile) ? fs.readFileSync(snapshotFile, 'utf8') : null;
  repo.write({'src/util.js': 'export const value = 2;\n', 'tests/util.test.js': "import test from 'node:test';\ntest('fails', () => { throw new Error('expected fixture failure'); });\n"});
  run = repo.run(['run', '--format', 'json']);
  assert.equal(run.status, 3);
  const failedEvidence = JSON.parse(run.stdout);
  assert.equal(failedEvidence.verification_status, 'failed');
  if (previousSnapshot) assert.equal(fs.readFileSync(snapshotFile, 'utf8'), previousSnapshot);
  else assert.ok(!fs.existsSync(snapshotFile));
});

test('Timeouts and incomplete output are not successful execution', (t) => {
  const hanging = config([
    {id: 'app', adapter: 'node', source: ['src/**'], tests: ['tests/*.test.js'], timeout_seconds: 1}
  ]);
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(hanging, null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n',
    'tests/hang.test.js': "setInterval(() => {}, 1000);\n"
  });
  repo.write({'src/util.js': 'export const value = 2;\n'});
  let run = repo.run(['run', '--format', 'json']);
  assert.equal(run.status, 5);
  assert.equal(JSON.parse(run.stdout).verification_status, 'incomplete');

  const commandConfig = config([
    {
      id: 'app',
      adapter: 'command',
      source: ['src/**'],
      tests: ['tests/*.test.js'],
      command: [process.execPath, '-e', 'console.log("finished")'],
      success_pattern: 'PASS'
    }
  ]);
  const second = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(commandConfig, null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n',
    'tests/placeholder.test.js': "import test from 'node:test';\ntest('placeholder', () => {});\n"
  });
  second.write({'src/util.js': 'export const value = 2;\n'});
  run = second.run(['run', '--format', 'json']);
  assert.equal(run.status, 5);
  assert.match(JSON.parse(run.stdout).execution.reason ?? JSON.parse(run.stdout).execution.components[0].reason, /success pattern/);
});

test('A workspace change during execution invalidates the evidence', (t) => {
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n',
    'tests/mutate.test.js': `import test from 'node:test';
import fs from 'node:fs';
import {value} from '../src/util.js';
test('mutate', () => {
  fs.writeFileSync(new URL('../src/generated.js', import.meta.url), "export const generated = 2;\\n");
  if (value !== 2) throw new Error('unexpected value');
});
`
  });
  repo.write({'src/util.js': 'export const value = 2;\n'});
  const run = repo.run(['run', '--format', 'json']);
  assert.equal(run.status, 6, `${run.stdout}\n${run.stderr}`);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.verification_status, 'stale-workspace');
  assert.equal(evidence.workspace.stable, false);
  assert.ok(!fs.existsSync(path.join(repo.root, '.nidarium-verify', 'snapshot.json')));
});

test('Evidence is bound to its workspace and becomes stale after a source change', (t) => {
  const repo = makeRepo(t, files());
  repo.write({'src/util.js': 'export const value = 2;\n'});
  const run = repo.run(['run', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr);
  let verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 0, verify.stdout);
  assert.equal(JSON.parse(verify.stdout).valid, true);
  const copied = JSON.parse(fs.readFileSync(path.join(repo.root, '.nidarium-verify', 'evidence.json'), 'utf8'));
  copied.workspace.root = path.join(repo.root, 'elsewhere');
  fs.writeFileSync(path.join(repo.root, '.nidarium-verify', 'copied.json'), `${JSON.stringify(copied)}\n`);
  verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/copied.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 6);
  assert.match(JSON.parse(verify.stdout).reasons.join(' '), /different workspace/);
  repo.write({'src/util.js': 'export const value = 3;\n'});
  verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 6);
  assert.match(JSON.parse(verify.stdout).reasons.join(' '), /stale/);
});

test('Stacked staged and unstaged changes are reported together', (t) => {
  const repo = makeRepo(t, files());
  repo.write({'src/util.js': 'export const value = 2;\n'});
  repo.git('add', 'src/util.js');
  repo.write({'src/other.js': 'export const other = 2;\n'});
  const result = plan(repo);
  assert.deepEqual(result.changes.map((change) => change.path).sort(), ['src/other.js', 'src/util.js']);
});

test('Staged scope reports only staged changes and leaves the worktree unchanged', (t) => {
  const repo = makeRepo(t, files());
  repo.write({'src/util.js': 'export const value = 2;\n'});
  repo.git('add', 'src/util.js');
  repo.write({
    'src/other.js': 'export const other = 2;\n',
    'src/untracked.js': 'export const untracked = 1;\n'
  });
  const otherBefore = fs.readFileSync(path.join(repo.root, 'src/other.js'), 'utf8');
  const statusBefore = repo.git('status', '--porcelain');

  const result = repo.run(['plan', '--staged', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const output = JSON.parse(result.stdout);
  assert.equal(output.scope.kind, 'staged');
  assert.equal(output.scope.delivery, false);
  assert.equal(output.scope.incremental, false);
  assert.deepEqual(output.changes.map((change) => change.path), ['src/util.js']);
  assert.deepEqual(output.changes[0].ranges, [{start: 1, end: 1}]);
  assert.ok(output.selection.tests.some((entry) => entry.path === 'tests/util.test.js'));
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/other.js'), 'utf8'), otherBefore);
  assert.equal(repo.git('status', '--porcelain'), statusBefore);

  const human = repo.run(['plan', '--staged']);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /Scope: staged, HEAD [0-9a-f]+/);
  assert.match(human.stdout, /Changed files: 1/);
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/other.js'), 'utf8'), otherBefore);
});

test('Staged scope is limited to plan and syntax and rejects other scopes', (t) => {
  const repo = makeRepo(t, files());
  repo.write({'src/util.js': 'export const value = 2;\n'});
  repo.git('add', 'src/util.js');
  for (const args of [
    ['run', '--staged'],
    ['static', '--staged'],
    ['plan', '--staged', '--working-tree'],
    ['plan', '--staged', '--base', 'main'],
    ['syntax', '--staged', '--base', 'main']
  ]) {
    const result = repo.run(args);
    assert.equal(result.status, 4, result.stderr || result.stdout);
  }
  let result = repo.run(['run', '--staged']);
  assert.match(result.stderr, /--staged is only supported for plan and syntax/);
  result = repo.run(['plan', '--staged', '--base', 'main']);
  assert.match(result.stderr, /--staged cannot be combined with another scope/);
});

test('Staged execution is rejected before the run lock or worktree reads', (t) => {
  const repo = makeRepo(t, files());
  repo.write({'src/util.js': 'export const value = 2;\n'});
  repo.git('add', 'src/util.js');
  assert.throws(
    () => runVerification({root: repo.root, options: {staged: true}}),
    /needs a safe snapshot/
  );
  assert.ok(!fs.existsSync(path.join(repo.root, '.nidarium-verify')));
});

test('Missing history is an explicit configuration-scope failure', (t) => {
  const repo = makeRepo(t);
  repo.write({'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`, 'src/util.js': 'export const value = 1;\n'});
  const result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 4);
  assert.match(JSON.parse(result.stdout).error, /no commit history/);
});

test('Explain names the file classification, dependents and selection reasons', (t) => {
  const repo = makeRepo(t, files());
  repo.write({'src/util.js': 'export const value = 2;\n'});
  const result = repo.run(['explain', '--file', 'src/util.js', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr);
  const explained = JSON.parse(result.stdout);
  assert.equal(explained.classification, 'source');
  assert.deepEqual(explained.components, ['app']);
  assert.ok(explained.dependent_tests.includes('tests/util.test.js'));
  assert.ok(explained.selection.tests.some((entry) => entry.path === 'tests/util.test.js'));
});

test('Affected selection excludes an unrelated failing component; full mode includes it', (t) => {
  const two = config([
    {id: 'backend', adapter: 'node', source: ['app/**'], tests: ['tests/*.test.js']},
    {id: 'frontend', adapter: 'node', source: ['web/**'], tests: ['web-tests/*.test.js']}
  ]);
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(two, null, 2)}\n`,
    'app/api.js': 'export const api = 1;\n',
    'web/app.js': 'export const ui = 1;\n',
    'tests/api.test.js': "import test from 'node:test';\nimport {api} from '../app/api.js';\ntest('api', () => {});\n",
    'web-tests/ui.test.js': "import test from 'node:test';\ntest('known unrelated failure', () => { throw new Error('unrelated'); });\n"
  });
  repo.write({'app/api.js': 'export const api = 2;\n'});
  const affected = repo.run(['run', '--format', 'json']);
  assert.equal(affected.status, 0, affected.stdout || affected.stderr);
  const evidence = JSON.parse(affected.stdout);
  assert.deepEqual(evidence.selection.selected.map((entry) => entry.path), ['tests/api.test.js']);
  const full = repo.run(['run', '--mode', 'full', '--format', 'json']);
  assert.equal(full.status, 3);
  assert.equal(JSON.parse(full.stdout).verification_status, 'failed');
});

test('Human plan output truncates a long selected-test list without failing', (t) => {
  const extra = {};
  for (let index = 0; index < 30; index += 1) extra[`tests/extra-${index}.test.js`] = passingTest(`extra ${index}`);
  const repo = makeRepo(t, files(extra));
  repo.write({'src/util.js': 'export const value = 2;\n'});
  const result = repo.run(['plan']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /\.\.\. \d+ more/);
});

test('Human plan output summarises a long change list without placeholder lines', (t) => {
  const extra = {};
  for (let index = 0; index < 30; index += 1) extra[`docs/note-${index}.md`] = `# Note ${index}\n`;
  const repo = makeRepo(t, files(extra));
  repo.write(Object.fromEntries(Object.keys(extra).map((file) => [file, `${file}\n`])));
  const result = repo.run(['plan', '--working-tree']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.doesNotMatch(result.stdout, /undefined/);
  assert.match(result.stdout, /Changed files: 30/);
  assert.match(result.stdout, /\.\.\. 5 more changes/);
});


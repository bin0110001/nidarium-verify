import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {config, makeRepo} from './helpers.js';

function pythonPrefix() {
  for (const [command, args] of [['py', ['-3']], ['python3', []], ['python', []]]) {
    const probe = spawnSync(command, [...args, '-c', 'import sys'], {encoding: 'utf8'});
    if (probe.status === 0) return [command, ...args];
  }
  return null;
}

const fakePytest = `import importlib.util
import os
import sys

sys.path.insert(0, os.getcwd())
passed = 0
failed = []
for target in sys.argv[1:]:
    if not target.startswith('tests/'):
        continue
    spec = importlib.util.spec_from_file_location('staged_test', target)
    module = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(module)
        for name in sorted(dir(module)):
            if name.startswith('test_'):
                getattr(module, name)()
                passed += 1
    except Exception:
        failed.append(target)
for target in failed:
    print('FAILED ' + target)
print(f'{passed} passed, {len(failed)} failed in 0.01s')
sys.exit(1 if failed else 0)
`;

function pytestConfig(prefix) {
  return config([
    {
      id: 'backend',
      adapter: 'pytest',
      source: ['app/**'],
      tests: ['tests/test_*.py'],
      command: [...prefix, 'tools/fake_pytest.py', '{tests}']
    }
  ], {execution: {python: prefix}});
}

function pytestRepo(t, prefix) {
  return makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(pytestConfig(prefix), null, 2)}\n`,
    'tools/fake_pytest.py': fakePytest,
    'app/db.py': 'def get():\n    return 1\n',
    'tests/test_db.py': 'from app.db import get\n\ndef test_value():\n    assert get() == 1\n'
  });
}

test('run --staged tests staged pytest content and records snapshot-bound evidence', (t) => {
  const prefix = pythonPrefix();
  if (!prefix) return t.skip('Python is not available');
  const repo = pytestRepo(t, prefix);
  repo.write({
    'app/db.py': 'def get():\n    return 2\n',
    'tests/test_db.py': 'from app.db import get\n\ndef test_value():\n    assert get() == 2\n'
  });
  repo.git('add', 'app/db.py', 'tests/test_db.py');
  repo.write({
    'app/db.py': 'def get():\n    return 1\n',
    'tests/test_extra.py': 'def test_extra():\n    assert False\n'
  });
  repo.remove('tests/test_db.py');
  const worktreeStatus = () => repo.git('status', '--porcelain')
    .split('\n')
    .filter((line) => line && !line.includes('.nidarium-verify/'))
    .join('\n');
  const statusBefore = worktreeStatus();

  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.scope.kind, 'staged');
  assert.equal(evidence.snapshot.kind, 'staged-index');
  assert.equal(evidence.snapshot.files, 4);
  assert.equal(evidence.workspace.content_digest_before, evidence.snapshot.digest);
  assert.equal(evidence.workspace.content_digest, evidence.snapshot.digest);
  assert.deepEqual(evidence.selection.selected.map((entry) => entry.path), ['tests/test_db.py']);
  assert.equal(evidence.execution.components[0].adapter, 'pytest');
  assert.deepEqual(evidence.execution.components[0].tool, {name: 'pytest', version: null, source: 'config'});
  assert.equal(evidence.execution.components[0].counts.passed, 1);
  assert.equal(evidence.execution.components[0].counts.failed, 0);
  assert.equal(fs.readFileSync(path.join(repo.root, 'app/db.py'), 'utf8'), 'def get():\n    return 1\n');
  assert.ok(!fs.existsSync(path.join(repo.root, 'tests/test_db.py')));
  assert.equal(worktreeStatus(), statusBefore, 'staged pytest leaves the worktree unchanged');
  assert.ok(!run.stdout.includes('nidarium-verify-staged-'), 'output does not expose the disposable snapshot path');

  const verify = repo.run(['verify-evidence', '--evidence', '.nidarium-verify/evidence-staged.json', '--config', 'nidarium-verify.json', '--format', 'json']);
  assert.equal(verify.status, 0, verify.stdout);
  assert.equal(JSON.parse(verify.stdout).valid, true);

  const direct = repo.run(['pre-commit', '--format', 'json']);
  assert.equal(direct.status, 0, direct.stderr || direct.stdout);
  const directEvidence = JSON.parse(direct.stdout);
  assert.equal(directEvidence.command, 'pre-commit');
  assert.equal(directEvidence.execution.components[0].adapter, 'pytest');
});

test('run --staged fails staged pytest tests even when the worktree passes them', (t) => {
  const prefix = pythonPrefix();
  if (!prefix) return t.skip('Python is not available');
  const repo = pytestRepo(t, prefix);
  repo.write({
    'app/db.py': 'def get():\n    return 2\n',
    'tests/test_db.py': 'from app.db import get\n\ndef test_value():\n    assert get() == 3\n'
  });
  repo.git('add', 'app/db.py', 'tests/test_db.py');
  repo.write({'app/db.py': 'def get():\n    return 3\n'});

  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 3, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  assert.equal(evidence.verification_status, 'failed');
  assert.equal(evidence.execution.components[0].adapter, 'pytest');
  assert.equal(evidence.execution.components[0].status, 'failed');
  assert.equal(evidence.execution.components[0].counts.failed, 1);
  assert.deepEqual(evidence.execution.components[0].failed_tests, ['tests/test_db.py']);
  assert.equal(fs.readFileSync(path.join(repo.root, 'app/db.py'), 'utf8'), 'def get():\n    return 3\n');

  const human = repo.run(['run', '--staged']);
  assert.equal(human.status, 3, human.stderr || human.stdout);
  assert.match(human.stdout, /Failed tests:\n  tests\/test_db\.py/);
  assert.match(human.stdout, /Next step: fix the failure, stage the fix, then run nidarium-verify pre-commit again\./);
});

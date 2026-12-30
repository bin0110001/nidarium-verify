import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {config, makeRepo} from './helpers.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function findPytest() {
  const candidates = [];
  if (process.env.NIDARIUM_VERIFY_PYTHON) candidates.push([process.env.NIDARIUM_VERIFY_PYTHON, []]);
  for (const relative of ['.venv/Scripts/python.exe', '.venv/bin/python', 'venv/Scripts/python.exe', 'venv/bin/python']) {
    const executable = path.join(ROOT, relative);
    if (fs.existsSync(executable)) candidates.push([executable, []]);
  }
  candidates.push(['python3', []], ['python', []], ['py', ['-3']]);
  const tried = [];
  for (const [command, args] of candidates) {
    tried.push([command, ...args].join(' '));
    const probe = spawnSync(command, [...args, '-m', 'pytest', '--version'], {encoding: 'utf8', timeout: 30000});
    if (probe.status === 0) return {prefix: [command, ...args], tried};
  }
  return {prefix: null, tried};
}

test('The pytest adapter parses real pytest pass and failure output', (t) => {
  const {prefix, tried} = findPytest();
  if (!prefix) {
    return t.skip(`real pytest is not available (tried: ${tried.join(', ')}); set NIDARIUM_VERIFY_PYTHON to an interpreter with pytest`);
  }
  const component = {
    id: 'python',
    adapter: 'pytest',
    source: ['src/**'],
    tests: ['tests/**/test_*.py'],
    python_roots: ['src']
  };
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(config([component], {execution: {python: prefix}}), null, 2)}\n`,
    'conftest.py': "import sys\nfrom pathlib import Path\nsys.path.insert(0, str(Path(__file__).parent / 'src'))\n",
    'src/shop/pricing.py': 'def total(prices):\n    return sum(prices)\n',
    'tests/test_pricing.py': 'from shop.pricing import total\n\ndef test_total():\n    assert total([1, 2]) == 3\n'
  });
  repo.write({'src/shop/pricing.py': '# Pricing helpers.\ndef total(prices):\n    return sum(prices)\n'});
  const result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.selection.selected_count, 1);
  assert.equal(evidence.execution.components[0].adapter, 'pytest');
  assert.equal(evidence.execution.components[0].counts.passed, 1);
  assert.equal(evidence.execution.components[0].counts.tests, 1);
  assert.equal(evidence.execution.components[0].runs[0].exit_code, 0);

  repo.git('checkout', '--', 'src/shop/pricing.py');
  repo.write({'tests/test_failing.py': 'def test_failure():\n    assert 1 == 2\n'});
  const failure = repo.run(['run', '--working-tree', '--format', 'json']);
  assert.equal(failure.status, 3, failure.stdout || failure.stderr);
  const failed = JSON.parse(failure.stdout);
  assert.equal(failed.verification_status, 'failed');
  assert.equal(failed.selection.selected_count, 1);
  assert.equal(failed.execution.components[0].adapter, 'pytest');
  assert.equal(failed.execution.components[0].counts.failed, 1);
  assert.equal(failed.execution.components[0].counts.tests, 1);
  assert.equal(failed.execution.components[0].runs[0].exit_code, 1);
});

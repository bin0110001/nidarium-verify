import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveNodeTool, runSelection} from '../../shared/scripts/impact/runner.js';
import {config, makeRepo} from './helpers.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function realTool(name) {
  const script = resolveNodeTool(ROOT, name);
  if (!script) return {ok: false, reason: `node_modules/${name} was not found`};
  const probe = spawnSync(process.execPath, [script, '--version'], {encoding: 'utf8', timeout: 30000});
  if (probe.status !== 0) return {ok: false, reason: `node_modules/${name} did not run`};
  return {ok: true};
}

function linkModules(repo) {
  const link = path.join(repo.root, 'node_modules');
  fs.symlinkSync(path.join(ROOT, 'node_modules'), link, process.platform === 'win32' ? 'junction' : 'dir');
  return () => fs.rmSync(link, {recursive: true, force: true});
}

function fakeTool(name, report, exitCode) {
  const manifest = {name, bin: {[name]: './cli.js'}};
  const script = `const fs = require('node:fs');
const args = process.argv.slice(2);
let output = null;
for (let index = 0; index < args.length; index += 1) {
  if (args[index].startsWith('--outputFile=')) output = args[index].slice('--outputFile='.length);
  else if (args[index] === '--outputFile') output = args[++index];
}
const report = ${JSON.stringify(report)};
fs.writeFileSync(output, JSON.stringify(Array.isArray(report) ? report[args.includes('case-0') ? 0 : 1] : report));
process.exit(${exitCode});
`;
  return {
    [`node_modules/${name}/package.json`]: `${JSON.stringify(manifest)}\n`,
    [`node_modules/${name}/cli.js`]: script
  };
}

const files = {
  'src/util.js': 'export const value = 1;\n',
  'tests/app.test.js': 'test("placeholder", () => {});\n'
};

test('The vitest adapter runs the local binary and reads its JSON report', (t) => {
  const component = {id: 'app', adapter: 'vitest', source: ['src/**'], tests: ['tests/*.test.js']};
  const repo = makeRepo(t, {
    ...fakeTool('vitest', {numTotalTests: 1, numPassedTests: 1, numFailedTests: 0, numPendingTests: 0, success: true}, 0),
    ...files,
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`
  });
  repo.write({'src/util.js': 'export const value = 2;\n'});
  const result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.execution.components[0].adapter, 'vitest');
  assert.equal(evidence.execution.components[0].counts.passed, 1);
});

test('The jest adapter reports failed counts from its JSON report', (t) => {
  const component = {id: 'app', adapter: 'jest', source: ['src/**'], tests: ['tests/*.test.js']};
  const repo = makeRepo(t, {
    ...fakeTool('jest', {numTotalTests: 1, numPassedTests: 0, numFailedTests: 1, numPendingTests: 0, success: false}, 1),
    ...files,
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`
  });
  repo.write({'src/util.js': 'export const value = 2;\n'});
  const result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 3, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'failed');
  assert.equal(evidence.execution.components[0].counts.failed, 1);
});

test('A missing runner tool reports incomplete execution', (t) => {
  const component = {id: 'app', adapter: 'vitest', source: ['src/**'], tests: ['tests/*.test.js']};
  const repo = makeRepo(t, {
    ...files,
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`
  });
  repo.write({'src/util.js': 'export const value = 2;\n'});
  const result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 5, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'incomplete');
  assert.deepEqual(evidence.execution.components[0].tool, {name: 'vitest', version: null, source: 'missing'});
  assert.match(evidence.execution.components[0].reason, /vitest is not installed in node_modules/);
});

test('The vitest adapter passes against a real installed vitest', (t) => {
  const tool = realTool('vitest');
  if (!tool.ok) return t.skip(`real vitest is not available (${tool.reason}); install it with "npm install -D vitest"`);
  const component = {id: 'app', adapter: 'vitest', source: ['src/**'], tests: ['tests/*.test.js']};
  const repo = makeRepo(t, {
    'package.json': '{"name":"real-vitest","private":true,"type":"module"}\n',
    '.gitignore': 'node_modules/\n',
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n',
    'tests/app.test.js': 'import {test, expect} from "vitest";\nimport {value} from "../src/util.js";\ntest("positive", () => expect(value).toBeGreaterThan(0));\ntest.skip("optional", () => {}); test.todo("future");\n'
  });
  const unlink = linkModules(repo);
  try {
    repo.write({'src/util.js': 'export const value = 2;\n'});
    const result = repo.run(['run', '--working-tree', '--format', 'json']);
    assert.equal(result.status, 0, result.stdout || result.stderr);
    const evidence = JSON.parse(result.stdout);
    assert.equal(evidence.verification_status, 'passed');
    assert.deepEqual(evidence.execution.components[0].counts, {tests: 3, passed: 1, failed: 0, skipped: 2});
  } finally {
    unlink();
  }
});

test('The jest adapter passes against a real installed jest', (t) => {
  const tool = realTool('jest');
  if (!tool.ok) return t.skip(`real jest is not available (${tool.reason}); install it with "npm install -D jest"`);
  const component = {id: 'app', adapter: 'jest', source: ['src/**'], tests: ['tests/*.test.js']};
  const repo = makeRepo(t, {
    'package.json': '{"name":"real-jest","private":true}\n',
    '.gitignore': 'node_modules/\n',
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`,
    'src/util.js': 'module.exports = {value: 1};\n',
    'tests/app.test.js': 'const {value} = require("../src/util.js");\ntest("positive", () => expect(value).toBeGreaterThan(0));\ntest.skip("optional", () => {}); test.todo("future");\n'
  });
  const unlink = linkModules(repo);
  try {
    repo.write({'src/util.js': 'module.exports = {value: 2};\n'});
    const result = repo.run(['run', '--working-tree', '--format', 'json']);
    assert.equal(result.status, 0, result.stdout || result.stderr);
    const evidence = JSON.parse(result.stdout);
    assert.equal(evidence.verification_status, 'passed');
    assert.deepEqual(evidence.execution.components[0].counts, {tests: 3, passed: 1, failed: 0, skipped: 2});
  } finally {
    unlink();
  }
});

const clean = {numTotalTests: 1, numPassedTests: 1, numFailedTests: 0, numPendingTests: 0, success: true};
const empty = {...clean, numTotalTests: 0, numPassedTests: 0};

for (const name of ['vitest', 'jest']) {
  test('REQ-QA-008: ' + name + ' reconciles JSON verdicts even at exit zero', t => {
    const repo = makeRepo(t);
    const component = {id: 'app', adapter: name};
    const execution = {timeout_seconds: 30, max_output_bytes: 200};
    function run(report, size = 1) {
      repo.write(fakeTool(name, report, 0));
      const tests = Array.from({length: size}, (_, i) => ({component: 'app', path: 'case-' + i}));
      return runSelection({root: repo.root, config: {components: [component], execution},
        selection: {tests, fallbacks: []}});
    }
    const hidden = run({...clean, testResults: [{assertionResults: [{status: 'failed', title: 'broken'}]}]});
    assert.equal(hidden.status, 'failed');
    assert.deepEqual(hidden.components[0].failed_tests, ['broken']);
    for (const [fields, expected] of [
      [{numFailedTestSuites: 1}, 'failed'],
      [{numRuntimeErrorTestSuites: 1}, 'failed'],
      [{testResults: [{status: 'failed', assertionResults: []}]}, 'failed'],
      [{wasInterrupted: true}, 'incomplete'],
      [{numTotalTests: 2}, 'incomplete'],
      [{numPassedTests: '1'}, 'incomplete'],
      [{numFailedTests: -1}, 'incomplete'],
      [{numPassedTests: undefined}, 'incomplete'],
      [{success: undefined}, 'incomplete'],
      [{testResults: {}}, 'incomplete'],
      [{testResults: [null]}, 'incomplete'],
      [{testResults: []}, 'incomplete'],
      [{testResults: [{assertionResults: [{status: 'unknown'}]}]}, 'incomplete'],
      [{testResults: [{assertionResults: [{status: 'skipped'}]}]}, 'incomplete'],
      [empty, 'no-tests-discovered']
    ]) {
      const result = run({...clean, ...fields});
      assert.equal(result.status, expected, JSON.stringify(fields));
      assert.equal(result.components[0].runs[0].status, expected);
    }
    const large = {...clean, numTotalTests: Number.MAX_SAFE_INTEGER, numPassedTests: Number.MAX_SAFE_INTEGER};
    const overflow = run([large, clean], 101);
    assert.equal(overflow.status, 'incomplete');
    assert.equal(overflow.components[0].counts.tests, null);
    const mixed = run([clean, empty], 101);
    assert.equal(mixed.status, 'incomplete');
    assert.deepEqual(mixed.components[0].runs.map(r => r.status), ['passed', 'no-tests-discovered']);
  });
}

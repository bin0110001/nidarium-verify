import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveNodeTool, runSelection} from '../../shared/scripts/impact/runner.js';
import {config, makeRepo} from './helpers.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function fakePlaywright(report, exitCode) {
  const script = `const fs = require('node:fs');
const report = ${JSON.stringify(report)};
const chunk = Array.isArray(report) ? report[process.argv.includes('case-0') ? 0 : 1] : report;
fs.writeFileSync(process.env.PLAYWRIGHT_JSON_OUTPUT_NAME, JSON.stringify(chunk));
process.exit(${exitCode});
`;
  return {
    'node_modules/@playwright/test/package.json': `${JSON.stringify({name: '@playwright/test', bin: {playwright: './cli.js'}})}\n`,
    'node_modules/@playwright/test/cli.js': script
  };
}

const files = {
  'src/util.js': 'export const value = 1;\n',
  'tests/app.test.js': 'test("placeholder", () => {});\n'
};

test('The playwright adapter reads its JSON report', (t) => {
  const component = {id: 'app', adapter: 'playwright', source: ['src/**'], tests: ['tests/*.test.js']};
  const repo = makeRepo(t, {
    ...fakePlaywright({stats: {expected: 1, skipped: 0, unexpected: 0, flaky: 0}}, 0),
    ...files,
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`
  });
  repo.write({'src/util.js': 'export const value = 2;\n'});
  const result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.execution.components[0].adapter, 'playwright');
  assert.equal(evidence.execution.components[0].counts.passed, 1);
  assert.equal(evidence.execution.components[0].counts.tests, 1);
});

test('The playwright adapter reports unexpected failures', (t) => {
  const component = {id: 'app', adapter: 'playwright', source: ['src/**'], tests: ['tests/*.test.js']};
  const repo = makeRepo(t, {
    ...fakePlaywright({stats: {expected: 1, skipped: 0, unexpected: 1, flaky: 0}}, 1),
    ...files,
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`
  });
  repo.write({'src/util.js': 'export const value = 2;\n'});
  const result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 3, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'failed');
  assert.equal(evidence.execution.components[0].counts.failed, 1);
  assert.equal(evidence.execution.components[0].counts.passed, 1);
});

test('A missing playwright tool reports incomplete execution', (t) => {
  const component = {id: 'app', adapter: 'playwright', source: ['src/**'], tests: ['tests/*.test.js']};
  const repo = makeRepo(t, {
    ...files,
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`
  });
  repo.write({'src/util.js': 'export const value = 2;\n'});
  const result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 5, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'incomplete');
  assert.match(evidence.execution.components[0].reason, /@playwright\/test is not installed in node_modules/);
});

test('The playwright adapter passes against a real installed playwright', (t) => {
  const script = resolveNodeTool(ROOT, '@playwright/test');
  if (!script) {
    return t.skip('real playwright is not available (node_modules/@playwright/test was not found); install it with "npm install -D @playwright/test"');
  }
  const probe = spawnSync(process.execPath, [script, '--version'], {encoding: 'utf8', timeout: 30000});
  if (probe.status !== 0) {
    return t.skip('real playwright is not available (node_modules/@playwright/test did not run); install it with "npm install -D @playwright/test"');
  }
  const component = {id: 'app', adapter: 'playwright', source: ['src/**'], tests: ['tests/*.test.js']};
  const repo = makeRepo(t, {
    'package.json': '{"name":"real-playwright","private":true}\n',
    '.gitignore': 'node_modules/\ntest-results/\n',
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n',
    'tests/app.test.js': 'const {test, expect} = require("@playwright/test");\ntest.describe("nested", () => {\n  test("positive", () => expect(1 + 1).toBe(2));\n  test.skip("optional", () => {});\n  test.fail("known issue", () => expect(1).toBe(2));\n});\n'
  });
  const link = path.join(repo.root, 'node_modules');
  fs.symlinkSync(path.join(ROOT, 'node_modules'), link, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    repo.write({'src/util.js': 'export const value = 2;\n'});
    const result = repo.run(['run', '--working-tree', '--format', 'json']);
    assert.equal(result.status, 0, result.stdout || result.stderr);
    const evidence = JSON.parse(result.stdout);
    assert.equal(evidence.verification_status, 'passed');
    assert.deepEqual(evidence.execution.components[0].counts, {tests: 3, passed: 2, failed: 0, skipped: 1});
  } finally {
    fs.rmSync(link, {recursive: true, force: true});
  }
});

const stats = {expected: 1, skipped: 0, unexpected: 0, flaky: 0};
function runReport(t, report, size = 1) {
  const component = {id: 'app', adapter: 'playwright'};
  const execution = {timeout_seconds: 30, max_output_bytes: 200};
  const repo = makeRepo(t);
  repo.write(fakePlaywright(report, 0));
  const tests = Array.from({length: size}, (_, i) => ({component: 'app', path: 'case-' + i}));
  return runSelection({root: repo.root, config: {components: [component], execution},
    selection: {tests, fallbacks: []}});
}

function suite(status, ok = true, details = {}) {
  return [{file: 'app.spec.js', suites: [{specs: [{title: 'check', ok, tests: [{status, ...details}]}]}]}];
}

for (const [name, report, expected] of [
  ['runner error', {stats, errors: [{message: 'private diagnostic'}]}, 'failed'],
  ['failed spec', {stats, suites: suite('expected', false)}, 'failed'],
  ['unexpected verdict', {stats, suites: suite('unexpected')}, 'failed'],
  ['contradictory totals', {stats, suites: suite('skipped')}, 'incomplete'],
  ['unknown verdict', {stats, suites: suite('unknown')}, 'incomplete'],
  ['no reported cases', {stats, suites: []}, 'incomplete'],
  ['malformed suites', {stats, suites: [null]}, 'incomplete'],
  ['malformed errors', {stats, errors: {}}, 'incomplete'],
  ['missing counter', {stats: {expected: 1}}, 'incomplete'],
  ['numeric string', {stats: {...stats, expected: '1'}}, 'incomplete'],
  ['negative count', {stats: {...stats, skipped: -1}}, 'incomplete'],
  ['unsafe total', {stats: {...stats, expected: Number.MAX_SAFE_INTEGER, flaky: 1}}, 'incomplete'],
  ['interrupted last attempt', {stats, suites: suite('expected', true, {
    expectedStatus: 'passed', results: [{status: 'interrupted'}]
  })}, 'incomplete'],
  ['contradictory last attempt', {stats, suites: suite('expected', true, {
    expectedStatus: 'passed', results: [{status: 'failed'}]
  })}, 'incomplete'],
  ['successful retry', {stats: {...stats, expected: 0, flaky: 1}, suites: suite('flaky', true, {
    expectedStatus: 'passed', results: [{status: 'failed'}, {status: 'passed'}]
  })}, 'passed']
]) {
  test('REQ-QA-008: Playwright exit zero with ' + name, t => {
    const result = runReport(t, report);
    assert.equal(result.status, expected);
    assert.equal(result.components[0].runs[0].status, expected);
    assert.ok(!JSON.stringify(result).includes('private diagnostic'));
    if (name === 'successful retry') assert.equal(result.components[0].counts.passed, 1);
    if (name === 'failed spec' || name === 'unexpected verdict') {
      assert.deepEqual(result.components[0].failed_tests, ['app.spec.js :: check']);
    }
  });
}

test('REQ-QA-008: an empty Playwright chunk cannot hide behind a passing chunk', t => {
  const result = runReport(t, [{stats}, {stats: {...stats, expected: 0}}], 101);
  assert.equal(result.status, 'incomplete');
  assert.deepEqual(result.components[0].runs.map(run => run.status), ['passed', 'no-tests-discovered']);
});

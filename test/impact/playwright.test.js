import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveNodeTool} from '../../shared/scripts/impact/runner.js';
import {config, makeRepo} from './helpers.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function fakePlaywright(report, exitCode) {
  const script = `const fs = require('node:fs');
fs.writeFileSync(process.env.PLAYWRIGHT_JSON_OUTPUT_NAME, JSON.stringify(${JSON.stringify(report)}));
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
    'tests/app.test.js': 'const {test, expect} = require("@playwright/test");\ntest("positive", () => expect(1 + 1).toBe(2));\n'
  });
  const link = path.join(repo.root, 'node_modules');
  fs.symlinkSync(path.join(ROOT, 'node_modules'), link, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    repo.write({'src/util.js': 'export const value = 2;\n'});
    const result = repo.run(['run', '--working-tree', '--format', 'json']);
    assert.equal(result.status, 0, result.stdout || result.stderr);
    const evidence = JSON.parse(result.stdout);
    assert.equal(evidence.verification_status, 'passed');
    assert.equal(evidence.execution.components[0].counts.passed, 1);
  } finally {
    fs.rmSync(link, {recursive: true, force: true});
  }
});

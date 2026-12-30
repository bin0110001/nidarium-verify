import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveNodeTool} from '../../shared/scripts/impact/runner.js';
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
fs.writeFileSync(output, JSON.stringify(${JSON.stringify(report)}));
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
    'tests/app.test.js': 'import {test, expect} from "vitest";\nimport {value} from "../src/util.js";\ntest("positive", () => expect(value).toBeGreaterThan(0));\n'
  });
  const unlink = linkModules(repo);
  try {
    repo.write({'src/util.js': 'export const value = 2;\n'});
    const result = repo.run(['run', '--working-tree', '--format', 'json']);
    assert.equal(result.status, 0, result.stdout || result.stderr);
    const evidence = JSON.parse(result.stdout);
    assert.equal(evidence.verification_status, 'passed');
    assert.equal(evidence.execution.components[0].counts.passed, 1);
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
    'tests/app.test.js': 'const {value} = require("../src/util.js");\ntest("positive", () => expect(value).toBeGreaterThan(0));\n'
  });
  const unlink = linkModules(repo);
  try {
    repo.write({'src/util.js': 'module.exports = {value: 2};\n'});
    const result = repo.run(['run', '--working-tree', '--format', 'json']);
    assert.equal(result.status, 0, result.stdout || result.stderr);
    const evidence = JSON.parse(result.stdout);
    assert.equal(evidence.verification_status, 'passed');
    assert.equal(evidence.execution.components[0].counts.passed, 1);
  } finally {
    unlink();
  }
});

// REQ-WF-036, REQ-WF-076: this repository starts, checks and guards work through the shared Nidarium tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync, spawnSync} from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {cwd: root, encoding: 'utf8'}).trim();
const run = (tools, ...args) => spawnSync(process.execPath, [path.join(root, 'scripts/work-agent.js'), ...args], {encoding: 'utf8', env: {...process.env, NIDARIUM_TOOLS: tools}});

function fakeTools(t) {
  const tools = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-tools-'));
  t.after(() => fs.rmSync(tools, {recursive: true, force: true}));
  fs.mkdirSync(path.join(tools, 'scripts'));
  fs.writeFileSync(path.join(tools, 'package.json'), '{"type":"module"}');
  for (const name of ['work-agent', 'land', 'session-hook']) {
    fs.writeFileSync(path.join(tools, `scripts/${name}.js`), `console.log(JSON.stringify(['${name}', ...process.argv.slice(2)]));process.exitCode = process.argv.includes('fail') ? 3 : 0;\n`);
  }
  return tools;
}

test('REQ-WF-076 each command reaches the shared tool for this repository', t => {
  const tools = fakeTools(t);
  const sent = (...args) => JSON.parse(run(tools, ...args).stdout);
  assert.deepEqual(sent('done', 'Two words'), ['work-agent', 'done', 'Two words']);
  assert.deepEqual(sent('check', 'origin/dev'), ['land', 'check', 'origin/dev', '--repo', root]);
  assert.deepEqual(sent('session-hook'), ['session-hook', common]);
  assert.equal(run(tools, 'done', 'fail').status, 3);
});

test('REQ-WF-076 missing tools stop a command but never a session', () => {
  const missing = path.join(os.tmpdir(), 'no-nidarium-tools');
  assert.equal(run(missing, 'start').status, 1);
  assert.equal(run(missing, 'session-hook').status, 0);
});

test('REQ-WF-036 work starts from dev, and main and dev accept no direct commit', () => {
  const policy = JSON.parse(fs.readFileSync(path.join(root, 'scm-policy.json'), 'utf8'));
  assert.equal(policy.defaultBranch, 'dev');
  assert.deepEqual(policy.protectedBranches, ['main', 'dev']);
  for (const branch of ['work/a-task', 'backup/work/a-task', 'backup/sweep/work/a-task']) assert.match(branch, new RegExp(policy.branchPattern));
});

test('REQ-WF-076 the push hook runs this repository\'s own checks', () => {
  assert.match(fs.readFileSync(path.join(root, '.githooks/pre-push'), 'utf8'), /\.githooks\/pre-push\.local/);
  assert.match(fs.readFileSync(path.join(root, '.githooks/pre-push.local'), 'utf8'), /work-agent\.js check/);
});

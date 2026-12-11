import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const CLI = fileURLToPath(new URL('../../shared/scripts/nidarium-verify.js', import.meta.url));

export function makeRepo(t, files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-impact-'));
  const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'core.autocrlf', 'false');
  const write = (entries) => {
    for (const [file, content] of Object.entries(entries)) {
      const full = path.join(root, file);
      fs.mkdirSync(path.dirname(full), {recursive: true});
      fs.writeFileSync(full, content, 'utf8');
    }
  };
  const remove = (file) => {
    fs.rmSync(path.join(root, file), {force: true});
  };
  const commit = (message = 'fixture') => {
    git('add', '-A');
    git('commit', '-qm', message);
  };
  write(files);
  if (Object.keys(files).length > 0) commit('initial fixture');
  const run = (args, options = {}) => spawnSync(process.execPath, [CLI, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: {...process.env, ...options.env},
    input: options.input
  });
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  return {root, git, write, remove, commit, run};
}

export function config(components, extra = {}) {
  return {
    version: 1,
    components,
    ...extra
  };
}

export function writeConfig(repo, value, name = 'nidarium-verify.json') {
  repo.write({[name]: `${JSON.stringify(value, null, 2)}\n`});
}

export function parse(result) {
  if (result.status !== 0 && !result.stdout.trim()) {
    throw new Error(`CLI exited ${result.status}: ${result.stderr}`);
  }
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`CLI output was not JSON (exit ${result.status}): ${result.stdout}\n${result.stderr}`);
  }
}

export function nodeConfig(extra = {}) {
  return config([
    {id: 'app', adapter: 'node', source: ['src/**'], tests: ['tests/*.test.js']}
  ], extra);
}

export const passingTest = (name = 'value') => `import test from 'node:test';
import assert from 'node:assert/strict';
import {value} from '../src/util.js';
test('${name}', () => assert.equal(value, 2));
`;

export const initialUtil = 'export const value = 1;\n';
export const changedUtil = 'export const value = 2;\n';

export function hasPython() {
  const candidates = [
    ['python3', []],
    ['python', []],
    ['py', ['-3']]
  ];
  for (const [command, args] of candidates) {
    const result = spawnSync(command, [...args, '-c', 'import sys'], {encoding: 'utf8'});
    if (result.status === 0) return true;
  }
  return false;
}

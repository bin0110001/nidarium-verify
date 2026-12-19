import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const rootPackage = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

function npmInvocation() {
  if (process.env.npm_execpath && fs.existsSync(process.env.npm_execpath)) return [process.execPath, [process.env.npm_execpath]];
  const beside = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (fs.existsSync(beside)) return [process.execPath, [beside]];
  const lib = path.resolve(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (fs.existsSync(lib)) return [process.execPath, [lib]];
  return ['npm', []];
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {encoding: 'utf8', ...options});
  assert.equal(result.status, 0, `${command} ${args.join(' ')} failed:\n${result.stdout}\n${result.stderr}`);
  return result;
}

test('a clean packed install works in an empty directory outside the checkout', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-packed-'));
  t.after(() => fs.rmSync(work, {recursive: true, force: true}));
  const [npm, npmArgs] = npmInvocation();

  const packed = run(npm, [...npmArgs, 'pack', '--pack-destination', work, '--json'], {cwd: repoRoot});
  const tarball = path.join(work, JSON.parse(packed.stdout)[0].filename);
  const consumer = path.join(work, 'consumer');
  fs.mkdirSync(consumer);
  fs.writeFileSync(path.join(consumer, 'package.json'), '{"name":"packed-consumer","private":true,"type":"module"}\n');
  run(npm, [...npmArgs, 'install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', tarball], {cwd: consumer});

  const installed = path.join(consumer, 'node_modules', '@nidarium', 'verify');
  const installedPackage = JSON.parse(fs.readFileSync(path.join(installed, 'package.json'), 'utf8'));
  assert.equal(installedPackage.version, rootPackage.version);
  for (const target of Object.values(installedPackage.exports)) {
    await import(pathToFileURL(path.join(installed, target)).href);
  }
  for (const target of Object.values(installedPackage.bin)) {
    assert.ok(fs.existsSync(path.join(installed, target)), `${target} should be packed`);
  }

  const skillCli = path.join(installed, 'skills', 'affected-verification', 'scripts', 'nidarium-verify.mjs');
  let result = run(process.execPath, [skillCli, 'version'], {cwd: consumer});
  assert.equal(result.stdout.trim(), rootPackage.version);

  const external = path.join(work, 'external');
  fs.mkdirSync(path.join(external, 'src'), {recursive: true});
  fs.mkdirSync(path.join(external, 'tests'), {recursive: true});
  fs.writeFileSync(path.join(external, 'package.json'), '{"name":"external","private":true}\n');
  fs.writeFileSync(path.join(external, 'src', 'util.js'), 'export const value = 1;\n');
  fs.writeFileSync(path.join(external, 'tests', 'util.test.js'), `import test from 'node:test';
import assert from 'node:assert/strict';
import {value} from '../src/util.js';
test('value', () => assert.equal(value, 2));
`);
  run('git', ['init', '-q', '-b', 'main'], {cwd: external});
  const cli = path.join(installed, 'shared', 'scripts', 'nidarium-verify.js');
  run(process.execPath, [cli, 'init'], {cwd: external});
  run('git', ['add', '-A'], {cwd: external});
  run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'initial'], {cwd: external});

  fs.writeFileSync(path.join(external, 'src', 'util.js'), 'export const value = 2;\n');
  result = run(process.execPath, [cli, 'plan', '--format', 'json'], {cwd: external});
  const plan = JSON.parse(result.stdout);
  assert.ok(plan.selection.tests.some((entry) => entry.path === 'tests/util.test.js'),
    'the installed command should select the affected test');
});

#!/usr/bin/env node
// Install pinned tools for the real-tool tests, then optionally run a command
// with GODOT, GDUNIT4_ADDON and NIDARIUM_VERIFY_PYTHON set for it.
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {fileURLToPath} from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const PINS = {
  godot: {
    version: '4.8-stable',
    versionOutput: '4.8.stable',
    baseUrl: 'https://github.com/godotengine/godot/releases/download/4.8-stable',
    assets: {
      'win32-x64': {
        archive: 'Godot_v4.8-stable_win64.exe.zip',
        executable: 'Godot_v4.8-stable_win64.exe',
        sha512: '77434f7784af1cdec189904028a8ba1fe491c101d95eed480f9fe09d960eb33c06bd1115b03f5ad70a644315973b869296eb1cc9b8be45940b0acce4a0dd9b7a'
      },
      'linux-x64': {
        archive: 'Godot_v4.8-stable_linux.x86_64.zip',
        executable: 'Godot_v4.8-stable_linux.x86_64',
        sha512: '3b56f9fe8f0ea24c9af9ed820d6f7897664aef4aa0fba5fa8cfc2ed6022782bba1a7a1ca69b940e680b0e942b3e154c651db1609c9eb9c96f31f2fad8352193b'
      }
    }
  },
  gdunit4: {
    version: '6.2.3',
    url: 'https://github.com/godot-gdunit-labs/gdUnit4/archive/refs/tags/v6.2.3.zip',
    sha512: '4a9356b6790b48d7a5b892c6590943d74abebbba2251b05d88965e205cc09e3ff51510f7aead806346893d642f0c23c9e6e27ac86c6660de408bffe6e6b86108'
  },
  pytest: {
    version: '9.2.0'
  },
  nodeTools: {
    vitest: '5.1.2',
    jest: '30.5.2',
    '@playwright/test': '1.66.0'
  }
};

const HELP = `Usage: node scripts/setup-real-tools.js [options] [-- COMMAND [ARG ...]]

Install pinned tools for the real-tool tests. Needs Python 3, npm and network
access. A verified tool is reused on later runs. The default folder is
.nidarium-verify/real-tools (ignored by Git).

Options:
  --dest DIR       Store tools in DIR.
  --help           Show this help.

With a command after --, the script sets the three environment variables and
runs the command with stdio inherited. Without a command, it prints a JSON
summary to stdout. Setup messages go to stderr.
`;

function log(message) {
  process.stderr.write(`${message}\n`);
}

function fail(message) {
  throw new Error(message);
}

function parseArgs(argv) {
  const options = {
    dest: path.join(ROOT, '.nidarium-verify', 'real-tools'),
    help: false,
    command: null
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') {
      const command = argv.slice(index + 1);
      if (command.length === 0) fail('missing command after --');
      options.command = command;
      break;
    }
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    if (arg === '--dest') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) fail(`${arg} needs a value`);
      options.dest = value;
      index += 1;
      continue;
    }
    fail(`unknown option: ${arg}; use --help`);
  }
  return options;
}

function sha512File(file) {
  return createHash('sha512').update(fs.readFileSync(file)).digest('hex');
}

async function download(url, target, expectedSha512, label) {
  if (fs.existsSync(target)) {
    if (sha512File(target) === expectedSha512) return;
    fs.rmSync(target, {force: true});
  }
  fs.mkdirSync(path.dirname(target), {recursive: true});
  const partial = `${target}.part`;
  fs.rmSync(partial, {force: true});
  log(`downloading ${label} ...`);
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(600000),
    headers: {'user-agent': 'nidarium-verify-real-tools'}
  });
  if (!response.ok || !response.body) fail(`download failed for ${label}: HTTP ${response.status}`);
  await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(partial));
  const actual = sha512File(partial);
  if (actual !== expectedSha512) {
    fs.rmSync(partial, {force: true});
    fail(`checksum mismatch for ${label}: expected sha512 ${expectedSha512}, got ${actual}`);
  }
  fs.renameSync(partial, target);
}

function extractZip(archive, dest) {
  fs.mkdirSync(dest, {recursive: true});
  if (process.platform === 'win32') {
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    if (fs.existsSync(tar)) {
      const result = spawnSync(tar, ['-xf', archive, '-C', dest], {encoding: 'utf8', timeout: 300000});
      if (result.status === 0) return;
    }
    const script = `Expand-Archive -LiteralPath '${archive.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`;
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {encoding: 'utf8', timeout: 300000});
    if (result.status !== 0) {
      fail(`could not extract ${path.basename(archive)}: ${result.stderr || result.stdout || result.error?.message || 'unknown error'}`);
    }
    return;
  }
  const unzip = spawnSync('unzip', ['-q', '-o', archive, '-d', dest], {encoding: 'utf8', timeout: 300000});
  if (unzip.status === 0) return;
  const fallback = spawnSync('python3', ['-m', 'zipfile', '-e', archive, dest], {encoding: 'utf8', timeout: 300000});
  if (fallback.status !== 0) {
    fail(`could not extract ${path.basename(archive)}: install unzip or use a Python 3 interpreter with zipfile`);
  }
}

function findFile(directory, name) {
  if (!fs.existsSync(directory)) return null;
  const stack = [directory];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, {withFileTypes: true});
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && entry.name === name) return full;
    }
  }
  return null;
}

function godotProbe(executable) {
  if (!executable || !fs.existsSync(executable)) return {ok: false, detail: 'executable not found'};
  const probe = spawnSync(executable, ['--version'], {encoding: 'utf8', timeout: 60000});
  const ok = probe.status === 0 && String(probe.stdout).includes(PINS.godot.versionOutput);
  return {ok, detail: probe.stderr || probe.stdout || probe.error?.message || 'unknown error'};
}

async function setupGodot(dest) {
  const key = `${process.platform}-${process.arch}`;
  const asset = PINS.godot.assets[key];
  if (!asset) fail(`no pinned Godot build for ${key}; supported: ${Object.keys(PINS.godot.assets).join(', ')}`);
  const dir = path.join(dest, `godot-${PINS.godot.version}`);
  const existing = findFile(dir, asset.executable);
  if (godotProbe(existing).ok) return {path: existing, reused: true};
  if (fs.existsSync(dir)) fs.rmSync(dir, {recursive: true, force: true});
  const archive = path.join(dest, 'downloads', asset.archive);
  await download(`${PINS.godot.baseUrl}/${asset.archive}`, archive, asset.sha512, `Godot ${PINS.godot.version} (${key})`);
  fs.mkdirSync(dir, {recursive: true});
  extractZip(archive, dir);
  const executable = findFile(dir, asset.executable);
  if (!executable) fail(`Godot executable ${asset.executable} was not found after extraction`);
  if (process.platform !== 'win32') fs.chmodSync(executable, 0o755);
  const check = godotProbe(executable);
  if (!check.ok) fail(`downloaded Godot did not report version ${PINS.godot.version}: ${check.detail}`);
  return {path: executable, reused: false};
}

async function setupGdUnit4(dest) {
  const dir = path.join(dest, `gdunit4-${PINS.gdunit4.version}`);
  const existingTool = findFile(dir, 'GdUnitCmdTool.gd');
  const existingAddon = existingTool ? path.dirname(path.dirname(existingTool)) : null;
  if (existingAddon && path.basename(existingAddon) === 'gdUnit4' && path.basename(path.dirname(existingAddon)) === 'addons') {
    return {path: existingAddon, reused: true};
  }
  if (fs.existsSync(dir)) fs.rmSync(dir, {recursive: true, force: true});
  const archive = path.join(dest, 'downloads', `gdunit4-v${PINS.gdunit4.version}.zip`);
  await download(PINS.gdunit4.url, archive, PINS.gdunit4.sha512, `GdUnit4 ${PINS.gdunit4.version}`);
  fs.mkdirSync(dir, {recursive: true});
  extractZip(archive, dir);
  const tool = findFile(dir, 'GdUnitCmdTool.gd');
  const addon = tool ? path.dirname(path.dirname(tool)) : null;
  if (!addon || path.basename(addon) !== 'gdUnit4' || path.basename(path.dirname(addon)) !== 'addons') {
    fail('the GdUnit4 archive did not contain addons/gdUnit4/bin/GdUnitCmdTool.gd');
  }
  return {path: addon, reused: false};
}

function pytestMatches(python) {
  if (!python || !fs.existsSync(python)) return false;
  const probe = spawnSync(python, ['-m', 'pytest', '--version'], {encoding: 'utf8', timeout: 60000});
  return probe.status === 0 && String(probe.stdout).includes(`pytest ${PINS.pytest.version}`);
}

function findBasePython() {
  const candidates = process.platform === 'win32'
    ? [['py', ['-3']], ['python', []], ['python3', []]]
    : [['python3', []], ['python', []]];
  for (const [command, args] of candidates) {
    const probe = spawnSync(command, [...args, '-c', 'import sys; print(sys.executable)'], {encoding: 'utf8', timeout: 30000});
    if (probe.status === 0 && probe.stdout.trim()) return {command, args, executable: probe.stdout.trim()};
  }
  fail('Python 3 was not found; install Python 3 to create the pinned pytest environment');
}

async function setupPytest(dest) {
  const venv = path.join(dest, `pytest-${PINS.pytest.version}`);
  const python = path.join(venv, ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']));
  if (pytestMatches(python)) return {path: python, reused: true};
  const base = findBasePython();
  if (fs.existsSync(venv)) fs.rmSync(venv, {recursive: true, force: true});
  fs.mkdirSync(path.dirname(venv), {recursive: true});
  log(`creating pytest ${PINS.pytest.version} environment with ${base.executable}`);
  const create = spawnSync(base.command, [...base.args, '-m', 'venv', venv], {encoding: 'utf8', timeout: 300000});
  if (create.status !== 0) {
    fail(`could not create pytest virtual environment: ${create.stderr || create.stdout || create.error?.message || 'unknown error'}`);
  }
  const install = spawnSync(python, ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--quiet', `pytest==${PINS.pytest.version}`], {encoding: 'utf8', timeout: 600000});
  if (install.status !== 0) {
    fail(`could not install pytest ${PINS.pytest.version}: ${install.stderr || install.stdout || install.error?.message || 'unknown error'}`);
  }
  if (!pytestMatches(python)) fail(`pytest ${PINS.pytest.version} did not install correctly`);
  return {path: python, reused: false};
}

function installedNodeToolVersion(name) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', ...name.split('/'), 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
}

function resolveNpmCli() {
  const candidates = [];
  if (process.env.npm_execpath && /npm-cli\.js$/.test(process.env.npm_execpath)) candidates.push(process.env.npm_execpath);
  const nodeDirectory = path.dirname(process.execPath);
  candidates.push(path.join(nodeDirectory, 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  candidates.push(path.join(nodeDirectory, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

async function setupNodeTools() {
  const missing = Object.entries(PINS.nodeTools).filter(([name, version]) => installedNodeToolVersion(name) !== version);
  if (missing.length === 0) return;
  const specs = Object.entries(PINS.nodeTools).map(([name, version]) => `${name}@${version}`);
  const args = ['install', '--no-save', '--package-lock=false', '--ignore-scripts', '--no-audit', '--no-fund', ...specs];
  const npmCli = resolveNpmCli();
  log(`installing pinned Node test tools: ${specs.join(', ')}`);
  const result = npmCli
    ? spawnSync(process.execPath, [npmCli, ...args], {cwd: ROOT, encoding: 'utf8', timeout: 600000})
    : spawnSync('npm', args, {cwd: ROOT, encoding: 'utf8', timeout: 600000, shell: process.platform === 'win32'});
  if (result.status !== 0) {
    fail(`npm install of Node test tools failed: ${result.stderr || result.stdout || result.error?.message || 'unknown error'}`);
  }
  for (const [name, version] of Object.entries(PINS.nodeTools)) {
    const actual = installedNodeToolVersion(name);
    if (actual !== version) fail(`Node test tool ${name} is ${actual ?? 'missing'}, expected ${version}`);
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const dest = path.resolve(options.dest);
  fs.mkdirSync(dest, {recursive: true});
  const godot = await setupGodot(dest);
  const gdunit4 = await setupGdUnit4(dest);
  const pytest = await setupPytest(dest);
  await setupNodeTools();
  const env = {GODOT: godot.path, GDUNIT4_ADDON: gdunit4.path, NIDARIUM_VERIFY_PYTHON: pytest.path};
  const summary = {
    pins: {
      godot: PINS.godot.version,
      gdunit4: PINS.gdunit4.version,
      pytest: PINS.pytest.version,
      nodeTools: PINS.nodeTools
    },
    tools: {
      godot: {path: godot.path, reused: godot.reused},
      gdunit4: {path: gdunit4.path, reused: gdunit4.reused},
      pytest: {path: pytest.path, reused: pytest.reused}
    },
    env
  };
  const state = (tool) => `${tool.path}${tool.reused ? ' (reused)' : ''}`;
  log(`Godot ${PINS.godot.version}: ${state(godot)}`);
  log(`GdUnit4 ${PINS.gdunit4.version}: ${state(gdunit4)}`);
  log(`pytest ${PINS.pytest.version}: ${state(pytest)}`);
  log('Environment for real-tool tests: GODOT, GDUNIT4_ADDON and NIDARIUM_VERIFY_PYTHON.');
  if (options.command) {
    const [command, ...args] = options.command;
    const child = spawnSync(command, args, {stdio: 'inherit', env: {...process.env, ...env}});
    if (child.error) fail(`could not start ${command}: ${child.error.message}`);
    return child.status ?? 1;
  }
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  return 0;
}

main().then((code) => {
  process.exitCode = code;
}).catch((error) => {
  process.stderr.write(`real-tools setup failed: ${error.message}\n`);
  process.exitCode = 1;
});

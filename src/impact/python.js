import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {normalizeRelative} from './util.js';

const SCRIPT = fileURLToPath(new URL('./python-deps.py', import.meta.url));
const PYTHON_EXTENSIONS = ['.py', '.pyi'];
const cache = new Map();

function candidate(command, args = []) {
  try {
    const output = execFileSync(command, [...args, '-c', 'import sys; print(sys.version.split()[0])'], {
      encoding: 'utf8',
      timeout: 10000,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    return {command, args, version: output};
  } catch {
    return null;
  }
}

export function findPython({root = process.cwd(), config = null, env = process.env} = {}) {
  const key = `${path.resolve(root)}\0${JSON.stringify(config?.execution?.python ?? null)}\0${env.NIDARIUM_VERIFY_PYTHON ?? ''}`;
  if (cache.has(key)) return cache.get(key);
  let found = null;
  if (env.NIDARIUM_VERIFY_PYTHON) found = candidate(env.NIDARIUM_VERIFY_PYTHON);
  if (!found && config?.execution?.python) {
    const [command, ...args] = config.execution.python;
    found = candidate(command, args);
  }
  if (!found) {
    const venvs = [
      path.join(root, '.venv', 'Scripts', 'python.exe'),
      path.join(root, '.venv', 'bin', 'python'),
      path.join(root, 'venv', 'Scripts', 'python.exe'),
      path.join(root, 'venv', 'bin', 'python')
    ];
    for (const executable of venvs) {
      if (fs.existsSync(executable)) {
        found = candidate(executable);
        if (found) break;
      }
    }
  }
  if (!found) {
    for (const entry of [['python3', []], ['python', []], ['py', ['-3']]]) {
      found = candidate(entry[0], entry[1]);
      if (found) break;
    }
  }
  cache.set(key, found);
  return found;
}

export function isPythonFile(file) {
  return PYTHON_EXTENSIONS.some((extension) => file.toLowerCase().endsWith(extension));
}

export function pythonModuleCandidates(file, module, level) {
  const parts = module ? module.split('.') : [];
  let baseParts;
  if (level > 0) {
    baseParts = path.posix.dirname(file).split('/').filter(Boolean);
    for (let index = 1; index < level; index += 1) baseParts.pop();
    baseParts.push(...parts);
  } else {
    baseParts = parts;
  }
  const base = baseParts.join('/');
  return [...new Set([`${base}.py`, `${base}/__init__.py`])];
}

export function resolvePythonImport(fromFile, record, fileSet, roots) {
  const [module, rawLevel] = record;
  const level = Number(rawLevel) || 0;
  if (level > 0) {
    for (const candidate of pythonModuleCandidates(fromFile, module, level)) {
      if (fileSet.has(candidate)) return {target: candidate, unresolved: null};
    }
    return {target: pythonModuleCandidates(fromFile, module, level)[0], unresolved: null};
  }
  const candidates = [];
  for (const rootPrefix of ['', ...roots.filter(Boolean)]) {
    for (const candidate of pythonModuleCandidates(fromFile, module, 0)) {
      candidates.push(normalizeRelative(rootPrefix ? `${rootPrefix}/${candidate}` : candidate));
    }
  }
  for (const candidate of candidates) {
    if (fileSet.has(candidate)) return {target: candidate, unresolved: null};
  }
  return {target: candidates[0] ?? null, unresolved: null};
}

// If Python is unavailable, mark every Python file dynamic. The selector then
// expands to the owning component instead of assuming that no dependents exist.
export function scanPythonFallback(text) {
  const specifiers = [];
  const dynamic = true;
  for (const match of String(text).matchAll(/^\s*(?:from\s+([A-Za-z0-9_.]+)\s+import|import\s+([A-Za-z0-9_.]+))/gm)) {
    specifiers.push(match[1] || match[2]);
  }
  return {imports: specifiers.map((module) => [module, 0]), dynamic};
}

export function parsePythonSources({root, files, sources = null, config = null, env = process.env}) {
  const interpreter = findPython({root, config, env});
  if (!interpreter) {
    return {available: false, interpreter: null, files: {}, reason: 'Python interpreter was not found'};
  }
  const payload = JSON.stringify({files, sources: sources ? Object.fromEntries(sources) : {}});
  const result = spawnSync(interpreter.command, [...interpreter.args, SCRIPT], {
    cwd: root,
    input: payload,
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 64 * 1024 * 1024
  });
  if (result.error || result.status !== 0) {
    return {
      available: true,
      interpreter,
      files: {},
      reason: result.error?.message || String(result.stderr || '').trim() || `Python scanner exited ${result.status}`
    };
  }
  try {
    const parsed = JSON.parse(result.stdout);
    return {available: true, interpreter, files: parsed.files, interpreterVersion: parsed.version, reason: null};
  } catch (error) {
    return {available: true, interpreter, files: {}, reason: `Python scanner returned invalid JSON: ${error.message}`};
  }
}

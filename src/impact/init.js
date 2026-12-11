import fs from 'node:fs';
import path from 'node:path';
import {DEFAULT_CONFIG_NAMES, validateConfig} from './config.js';
import {listRepositoryFiles} from './discovery.js';
import {ConfigError} from './errors.js';
import {assertRepositoryRoot} from './git.js';
import {isSafeRelative, normalizeRelative, sortedUnique} from './util.js';

const JS = /\.(mjs|cjs|js|jsx|ts|tsx)$/i;
const JS_TEST = /\.(test|spec)\.(mjs|cjs|js|jsx|ts|tsx)$/i;
const PY_TEST = /(^|\/)(test_[^/]*\.py|[^/]*_test\.py)$/i;
const TEST_DIRS = new Set(['test', 'tests', '__tests__', 'spec']);
const IGNORED_TOP = new Set([
  'node_modules', '.git', 'dist', 'build', 'coverage', 'out', '.next', '.venv', 'venv', '__pycache__', '.cache', '.nidarium-verify'
]);
const BUILD_FILES = new Set([
  'package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'npm-shrinkwrap.json',
  'pyproject.toml', 'setup.py', 'setup.cfg', 'tox.ini', 'requirements.txt', 'conftest.py', 'Dockerfile'
]);
const TRIGGER_FILES = new Set([
  'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'npm-shrinkwrap.json',
  'pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'Dockerfile', 'docker-compose.yml', 'compose.yaml'
]);

const top = (file) => (file.includes('/') ? file.split('/')[0] : '.');
const directory = (file) => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '.');
const extension = (file) => file.slice(file.lastIndexOf('.') + 1).toLowerCase();
const ignored = (file) => IGNORED_TOP.has(top(file)) || BUILD_FILES.has(file.split('/').pop());

function isJsTest(file) {
  if (!JS.test(file)) return false;
  return JS_TEST.test(file) || TEST_DIRS.has(top(file));
}

function isPythonTest(file) {
  return PY_TEST.test(file);
}

function pattern(directoryPath, rest) {
  return directoryPath === '.' ? rest : `${directoryPath}/${rest}`;
}

export function detectConfiguration(files) {
  const jsFiles = files.filter((file) => JS.test(file) && !isJsTest(file) && !ignored(file));
  const jsTests = files.filter((file) => isJsTest(file) && !ignored(file));
  const pythonFiles = files.filter((file) => file.toLowerCase().endsWith('.py') && !isPythonTest(file) && !ignored(file));
  const pythonTests = files.filter((file) => isPythonTest(file) && !ignored(file));
  const components = [];
  const warnings = [];

  if (jsTests.length > 0) {
    const roots = sortedUnique(jsFiles.map(top)).filter((entry) => entry !== '.');
    const source = roots.map((root) => `${root}/**`);
    for (const entry of sortedUnique(jsFiles.filter((file) => top(file) === '.').map(extension))) source.push(`*.${entry}`);
    if (source.length === 0) {
      warnings.push('Node test files were found but no Node source files outside the tests; add the source globs by hand.');
    } else {
      const tests = [];
      for (const file of jsTests) {
        const parent = directory(file);
        const type = extension(file);
        if (JS_TEST.test(file)) {
          tests.push(pattern(parent, `**/*.test.${type}`), pattern(parent, `**/*.spec.${type}`));
        } else {
          // Node runs every JavaScript file in a test directory. Keep that scope.
          tests.push(pattern(parent, `**/*.${type}`));
        }
      }
      components.push({id: 'node', adapter: 'node', source, tests: sortedUnique(tests)});
    }
  }

  if (pythonTests.length > 0) {
    const roots = sortedUnique(pythonFiles.map(top)).filter((entry) => entry !== '.');
    const source = roots.map((root) => `${root}/**`);
    if (pythonFiles.some((file) => top(file) === '.')) source.push('*.py');
    if (source.length === 0) {
      warnings.push('Python test files were found but no Python source files outside the tests; add the source globs by hand.');
    } else {
      const tests = [];
      for (const file of pythonTests) {
        const parent = directory(file);
        tests.push(pattern(parent, '**/test_*.py'), pattern(parent, '**/*_test.py'));
      }
      const component = {id: 'python', adapter: 'pytest', source, tests: sortedUnique(tests)};
      if (roots.length > 0) component.python_roots = roots;
      components.push(component);
    }
  }

  if (components.length === 0) {
    throw new ConfigError('nidarium-verify init found no supported Node or Python tests; write a configuration by hand');
  }

  const triggers = files.filter((file) => !file.includes('/') && TRIGGER_FILES.has(file));
  if (files.some((file) => /^requirements[^/]*\.txt$/.test(file))) triggers.push('requirements*.txt');
  const config = {version: 1, components};
  if (triggers.length > 0) config.full_suite_triggers = sortedUnique(triggers);

  warnings.push('No mappings or smoke tests were generated; add them if the project needs them.');
  if (components.some((component) => component.adapter === 'pytest')) {
    warnings.push('Python dependency scanning needs an interpreter; set execution.python if it is not on PATH.');
  }

  return {config, warnings};
}

export function initProject({root, target = null, force = false}) {
  const resolved = path.resolve(root);
  assertRepositoryRoot(resolved);
  const name = normalizeRelative(target ?? 'nidarium-verify.json');
  if (!isSafeRelative(name)) throw new ConfigError('The configuration path must be repository-relative');

  const other = DEFAULT_CONFIG_NAMES.find((candidate) => candidate !== name && fs.existsSync(path.join(resolved, candidate)));
  if (other) throw new ConfigError(`Another configuration already exists: ${other}; use that file or remove it first`);
  const targetPath = path.join(resolved, name);
  if (!force && fs.existsSync(targetPath)) throw new ConfigError(`${name} already exists; use --force to replace it`);

  const {config, warnings} = detectConfiguration(listRepositoryFiles(resolved));
  validateConfig(config, name);
  try {
    fs.writeFileSync(targetPath, `${JSON.stringify(config, null, 2)}\n`, {encoding: 'utf8', flag: force ? 'w' : 'wx'});
  } catch (error) {
    throw new ConfigError(`Cannot write ${name}: ${error.message}`);
  }
  return {config_path: name, config, warnings};
}

export function formatInit(result) {
  const lines = [`Wrote ${result.config_path}`, ''];
  for (const component of result.config.components) {
    lines.push(`${component.id} (${component.adapter})`);
    lines.push(`  source: ${component.source.join(', ')}`);
    lines.push(`  tests: ${component.tests.join(', ')}`);
    if (component.python_roots?.length) lines.push(`  python roots: ${component.python_roots.join(', ')}`);
  }
  if (result.config.full_suite_triggers?.length) {
    lines.push('', `Full-suite triggers: ${result.config.full_suite_triggers.join(', ')}`);
  }
  if (result.warnings.length > 0) {
    lines.push('', 'Warnings:');
    for (const warning of result.warnings) lines.push(`  ${warning}`);
  }
  lines.push('', 'Review the file before the first run. It contains no commands and makes no release decision.');
  return `${lines.join('\n')}\n`;
}

import fs from 'node:fs';
import path from 'node:path';
import {ConfigError} from './errors.js';
import {parseYaml} from './yaml.js';
import {isSafeRelative, normalizeRelative, sha256Text} from './util.js';

export const DEFAULT_CONFIG_NAMES = [
  'nidarium-verify.yaml',
  'nidarium-verify.yml',
  '.nidarium-verify.yaml',
  '.nidarium-verify.yml',
  'nidarium-verify.json'
];

const MODES = new Set(['affected', 'smoke', 'full']);
const TOOL_VERSION_KEYS = new Set(['node', 'python', 'pytest', 'vitest', 'jest', 'playwright', 'dotnet', 'cargo', 'godot']);
export const ADAPTERS = ['node', 'pytest', 'vitest', 'jest', 'playwright', 'dotnet', 'cargo', 'godot', 'command'];
const ADAPTER_SET = new Set(ADAPTERS);
const STATIC_CATEGORIES = new Set(['syntax', 'format', 'lint', 'typecheck', 'complexity', 'custom']);
const STATIC_PARSERS = new Set(['location-lines']);

function fail(message) {
  throw new ConfigError(message);
}

function object(value, where) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(`${where} must be a mapping`);
  return value;
}

function keys(value, allowed, where) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(`${where} has unknown key "${key}"`);
  }
}

function nonEmptyString(value, where) {
  if (typeof value !== 'string' || value.trim() === '') fail(`${where} must be a non-empty string`);
  return value;
}

function relativePath(value, where) {
  const text = nonEmptyString(value, where);
  if (/^[A-Za-z]:/.test(text) || text.startsWith('/') || text.startsWith('\\')) fail(`${where} must be a repository-relative path`);
  const normalized = normalizeRelative(text);
  if (!isSafeRelative(normalized)) fail(`${where} must be a repository-relative path`);
  return normalized;
}

function stringList(value, where, {allowEmpty = true} = {}) {
  if (!Array.isArray(value)) fail(`${where} must be a list`);
  if (!allowEmpty && value.length === 0) fail(`${where} must not be empty`);
  return value.map((entry, index) => nonEmptyString(entry, `${where}[${index}]`));
}

function globList(value, where, options) {
  return stringList(value, where, options).map((glob, index) => {
    if (/^[A-Za-z]:/.test(glob) || glob.startsWith('/') || glob.startsWith('\\')) {
      fail(`${where}[${index}] must be a repository-relative glob`);
    }
    const normalized = normalizeRelative(glob);
    if (!isSafeRelative(normalized)) fail(`${where}[${index}] must be a repository-relative glob`);
    return normalized;
  });
}

function positiveInteger(value, where) {
  if (!Number.isSafeInteger(value) || value <= 0) fail(`${where} must be a positive integer`);
  return value;
}

function checkMode(value, where) {
  if (!MODES.has(value)) fail(`${where} must be one of affected, smoke or full`);
  return value;
}

export function loadConfig(root, requested) {
  let configPath = requested || null;
  if (!configPath) {
    for (const name of DEFAULT_CONFIG_NAMES) {
      const candidate = path.join(root, name);
      if (fs.existsSync(candidate)) {
        configPath = candidate;
        break;
      }
    }
    if (!configPath) fail(`No impact configuration found in ${root}. Expected one of: ${DEFAULT_CONFIG_NAMES.join(', ')}`);
  } else if (!path.isAbsolute(configPath)) {
    configPath = path.join(root, configPath);
  }
  if (!fs.existsSync(configPath)) fail(`Impact configuration does not exist: ${configPath}`);
  let raw;
  try {
    raw = fs.readFileSync(configPath, 'utf8');
  } catch (error) {
    fail(`Cannot read impact configuration: ${error.message}`);
  }
  let parsed;
  try {
    parsed = configPath.toLowerCase().endsWith('.json') ? JSON.parse(raw) : parseYaml(raw);
  } catch (error) {
    fail(`Invalid impact configuration ${configPath}: ${error.message}`);
  }
  const config = validateConfig(parsed, configPath);
  config.configPath = configPath;
  config.configSha256 = sha256Text(raw);
  config.configVersion = config.version;
  return config;
}

export function validateConfig(input, source = '<configuration>') {
  const root = object(input, 'configuration');
  keys(root, ['version', 'selection', 'components', 'mappings', 'full_suite_triggers', 'fixtures', 'regression', 'execution', 'static_checks', 'tool_versions'], 'configuration');
  if (root.version !== 1) fail(`${source}: version must be 1`);

  const selectionInput = root.selection === undefined ? {} : object(root.selection, 'selection');
  keys(selectionInput, ['default_mode', 'granularity', 'mandatory_smoke'], 'selection');
  const selection = {
    default_mode: checkMode(selectionInput.default_mode ?? 'affected', 'selection.default_mode'),
    granularity: selectionInput.granularity ?? 'test_file',
    mandatory_smoke: globList(selectionInput.mandatory_smoke ?? [], 'selection.mandatory_smoke')
  };
  if (selection.granularity !== 'test_file') fail('selection.granularity must be test_file in version 1');

  const executionInput = root.execution === undefined ? {} : object(root.execution, 'execution');
      keys(executionInput, ['timeout_seconds', 'max_output_bytes', 'python', 'dotnet', 'cargo', 'godot'], 'execution');
  const execution = {
    timeout_seconds: executionInput.timeout_seconds === undefined ? 900 : positiveInteger(executionInput.timeout_seconds, 'execution.timeout_seconds'),
    max_output_bytes: executionInput.max_output_bytes === undefined ? 200000 : positiveInteger(executionInput.max_output_bytes, 'execution.max_output_bytes'),
    python: executionInput.python === undefined ? null : stringList(executionInput.python, 'execution.python', {allowEmpty: false}),
    dotnet: executionInput.dotnet === undefined ? null : stringList(executionInput.dotnet, 'execution.dotnet', {allowEmpty: false}),
    cargo: executionInput.cargo === undefined ? null : stringList(executionInput.cargo, 'execution.cargo', {allowEmpty: false}),
    godot: executionInput.godot === undefined ? null : stringList(executionInput.godot, 'execution.godot', {allowEmpty: false})
  };

  if (!Array.isArray(root.components) || root.components.length === 0) fail('components must be a non-empty list');
  const ids = new Set();
  const components = root.components.map((entry, index) => {
    const where = `components[${index}]`;
    const component = object(entry, where);
    keys(component, ['id', 'source', 'tests', 'adapter', 'command', 'version_command', 'success_pattern', 'timeout_seconds', 'smoke', 'triggers', 'fixtures', 'python_roots', 'project'], where);
    const id = nonEmptyString(component.id, `${where}.id`);
    if (ids.has(id)) fail(`${where}.id "${id}" is duplicated`);
    ids.add(id);
    const adapter = component.adapter;
    if (!ADAPTER_SET.has(adapter)) fail(`${where}.adapter must be ${ADAPTERS.slice(0, -1).join(', ')} or ${ADAPTERS.at(-1)}`);
    const result = {
      id,
      source: globList(component.source ?? [], `${where}.source`, {allowEmpty: false}),
      tests: globList(component.tests ?? [], `${where}.tests`, {allowEmpty: false}),
      adapter,
      command: component.command === undefined ? null : stringList(component.command, `${where}.command`, {allowEmpty: false}),
      version_command: component.version_command === undefined ? null : stringList(component.version_command, `${where}.version_command`, {allowEmpty: false}),
      success_pattern: component.success_pattern === undefined ? null : nonEmptyString(component.success_pattern, `${where}.success_pattern`),
      timeout_seconds: component.timeout_seconds === undefined ? null : positiveInteger(component.timeout_seconds, `${where}.timeout_seconds`),
      smoke: globList(component.smoke ?? [], `${where}.smoke`),
      triggers: globList(component.triggers ?? [], `${where}.triggers`),
      fixtures: globList(component.fixtures ?? [], `${where}.fixtures`),
      python_roots: globList(component.python_roots ?? [], `${where}.python_roots`),
      project: component.project === undefined ? null : relativePath(component.project, `${where}.project`)
    };
    if (adapter === 'command' && (!result.command || result.command.length === 0)) fail(`${where}.command is required for the command adapter`);
    if (adapter === 'command' && !result.success_pattern) fail(`${where}.success_pattern is required for the command adapter so a zero exit is not treated as success`);
    if (['node', 'vitest', 'jest', 'playwright'].includes(adapter) && result.command) fail(`${where}.command is not supported for the ${adapter} adapter`);
    if (['dotnet', 'cargo', 'godot'].includes(adapter) && !result.project) fail(`${where}.project is required for the ${adapter} adapter`);
    if (!['dotnet', 'cargo', 'godot'].includes(adapter) && result.project) fail(`${where}.project is only supported for the dotnet, cargo and godot adapters`);
    if (result.success_pattern) {
      try {
        new RegExp(result.success_pattern);
      } catch (error) {
        fail(`${where}.success_pattern is not a valid regular expression: ${error.message}`);
      }
    }
    return result;
  });

  const fixtures = globList(root.fixtures ?? [], 'fixtures');
  const triggers = globList(root.full_suite_triggers ?? [], 'full_suite_triggers');

  if (root.static_checks !== undefined && (!Array.isArray(root.static_checks) || root.static_checks.length === 0)) {
    fail('static_checks must be a non-empty list');
  }
  const staticIds = new Set();
  const staticChecks = (root.static_checks ?? []).map((entry, index) => {
    const where = `static_checks[${index}]`;
    const check = object(entry, where);
    keys(check, ['id', 'category', 'command', 'version_command', 'files', 'parser'], where);
    const id = nonEmptyString(check.id, `${where}.id`);
    if (staticIds.has(id)) fail(`${where}.id "${id}" is duplicated`);
    staticIds.add(id);
    if (!STATIC_CATEGORIES.has(check.category)) {
      fail(`${where}.category must be one of syntax, format, lint, typecheck, complexity or custom`);
    }
    const parser = check.parser ?? 'location-lines';
    if (!STATIC_PARSERS.has(parser)) fail(`${where}.parser must be location-lines`);
    return {
      id,
      category: check.category,
      command: stringList(check.command, `${where}.command`, {allowEmpty: false}),
      version_command: check.version_command === undefined ? null : stringList(check.version_command, `${where}.version_command`, {allowEmpty: false}),
      files: globList(check.files, `${where}.files`, {allowEmpty: false}),
      parser
    };
  });

  const toolVersionsInput = root.tool_versions === undefined ? {} : object(root.tool_versions, 'tool_versions');
  const toolVersions = {};
  for (const [name, expected] of Object.entries(toolVersionsInput)) {
    const componentId = name.startsWith('component:') ? name.slice('component:'.length) : null;
    const staticId = name.startsWith('static:') ? name.slice('static:'.length) : null;
    if (!TOOL_VERSION_KEYS.has(name)
      && !(componentId !== null && ids.has(componentId))
      && !(staticId !== null && staticIds.has(staticId))) {
      if (componentId !== null) fail(`tool_versions has unknown component "${componentId}"`);
      if (staticId !== null) fail(`tool_versions has unknown static check "${staticId}"`);
      fail(`tool_versions has unknown key "${name}"`);
    }
    toolVersions[name] = nonEmptyString(expected, `tool_versions.${name}`).trim();
  }

  if (root.mappings !== undefined && !Array.isArray(root.mappings)) fail('mappings must be a list');
  const mappings = (root.mappings ?? []).map((entry, index) => {
    const where = `mappings[${index}]`;
    const mapping = object(entry, where);
    keys(mapping, ['changed', 'include', 'exclude'], where);
    return {
      changed: globList(mapping.changed ?? [], `${where}.changed`, {allowEmpty: false}),
      include: globList(mapping.include ?? [], `${where}.include`, {allowEmpty: false}),
      exclude: globList(mapping.exclude ?? [], `${where}.exclude`)
    };
  });

  const regressionInput = root.regression === undefined ? {} : object(root.regression, 'regression');
  keys(regressionInput, ['schedule', 'before_stable_release'], 'regression');
  const regression = {
    schedule: regressionInput.schedule === undefined ? null : nonEmptyString(regressionInput.schedule, 'regression.schedule'),
    before_stable_release: regressionInput.before_stable_release === undefined ? null : nonEmptyString(regressionInput.before_stable_release, 'regression.before_stable_release')
  };

  return {version: 1, selection, execution, components, mappings, full_suite_triggers: triggers, fixtures, regression, static_checks: staticChecks, tool_versions: toolVersions};
}

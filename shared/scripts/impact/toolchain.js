import os from 'node:os';
import {ConfigError} from './errors.js';
import {gitVersion} from './git.js';
import {findPython} from './python.js';
import {componentAdapterTool, configuredCommandTool} from './runner.js';

export function toolchainIdentity({root, config, env = process.env}) {
  const python = findPython({root, config, env});
  return {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    os_release: os.release(),
    git: gitVersion(root),
    python: python
      ? {available: true, command: python.command, args: python.args, version: python.version, source: python.source}
      : {available: false, command: null, args: [], version: null, source: null}
  };
}

function normalizedVersion(value) {
  return String(value).trim().replace(/^[vV]/, '');
}

// An expected version matches exactly or as a prefix at a dot boundary.
export function versionMatches(actual, expected) {
  if (typeof actual !== 'string' || actual.trim() === '') return false;
  const current = normalizedVersion(actual);
  const wanted = normalizedVersion(expected);
  return current === wanted || current.startsWith(`${wanted}.`);
}

function resolveExpectedTool({root, config, name, env = process.env}) {
  if (name === 'python') {
    const python = findPython({root, config, env});
    return {name, version: python?.version ?? null, source: python ? python.source : 'missing'};
  }
  if (name.startsWith('component:')) {
    const id = name.slice('component:'.length);
    const component = config.components.find((entry) => entry.id === id);
    return component
      ? componentAdapterTool({root, toolRoot: root, config, component, env})
      : {name: id, version: null, source: 'missing'};
  }
  if (name.startsWith('static:')) {
    const id = name.slice('static:'.length);
    const check = (config.static_checks ?? []).find((entry) => entry.id === id);
    return check
      ? configuredCommandTool(check.command, {versionCommand: check.version_command})
      : {name: id, version: null, source: 'missing'};
  }
  return componentAdapterTool({root, toolRoot: root, config, component: {adapter: name}, env});
}

export function toolVersionMismatchDetail(entry) {
  return `${entry.tool} expected ${entry.expected}, resolved ${entry.actual ?? 'not found'}${entry.actual == null ? ` (${entry.source})` : ''}`;
}

export function toolVersionMismatches({root, config, env = process.env}) {
  const mismatches = [];
  for (const [name, expected] of Object.entries(config.tool_versions ?? {})) {
    const resolved = resolveExpectedTool({root, config, name, env});
    if (!versionMatches(resolved.version, expected)) {
      mismatches.push({tool: name, expected, actual: resolved.version ?? null, source: resolved.source});
    }
  }
  return mismatches;
}

export function assertToolVersions({root, config, env = process.env}) {
  const mismatches = toolVersionMismatches({root, config, env});
  if (mismatches.length > 0) {
    throw new ConfigError(`Expected tool versions do not match: ${mismatches.map(toolVersionMismatchDetail).join('; ')}`);
  }
}

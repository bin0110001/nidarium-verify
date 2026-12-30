import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ConfigError} from './errors.js';
import {assertRepositoryRoot, gitConfig, gitPath} from './git.js';

const HOOK_SCHEMA = 'nidarium-verify-hook/v1';
const HOOK_MARKER = '# nidarium-verify pre-commit hook v1';
const CLI_SCRIPT = fileURLToPath(new URL('../nidarium-verify.js', import.meta.url));

function shellQuote(value) {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function forwardSlashes(value) {
  return value.replace(/\\/g, '/');
}

function hookPath(root) {
  assertRepositoryRoot(root);
  const configured = gitConfig(root, 'core.hooksPath');
  const directory = configured ? path.resolve(root, configured) : gitPath(root, 'hooks');
  return path.join(directory, 'pre-commit');
}

// The hook calls the direct staged check. It is developer feedback only and can
// always be bypassed with git commit --no-verify.
function hookContent() {
  return [
    '#!/bin/sh',
    HOOK_MARKER,
    '# Developer feedback, not a merge gate. Bypass with: git commit --no-verify',
    `exec ${shellQuote(forwardSlashes(process.execPath))} ${shellQuote(forwardSlashes(CLI_SCRIPT))} pre-commit`,
    ''
  ].join('\n');
}

function readHook(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function stateOf(content) {
  return content === null ? 'absent' : content.includes(HOOK_MARKER) ? 'installed' : 'foreign';
}

export function hookStatus(root) {
  const file = hookPath(root);
  const state = stateOf(readHook(file));
  return {schema: HOOK_SCHEMA, command: 'hook', action: 'status', path: file, state, installed: state === 'installed'};
}

export function installHook(root) {
  const file = hookPath(root);
  if (stateOf(readHook(file)) === 'foreign') {
    throw new ConfigError(`An existing pre-commit hook at ${file} was not installed by nidarium-verify; remove or move it first`);
  }
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, hookContent(), {encoding: 'utf8', mode: 0o755});
  try {
    fs.chmodSync(file, 0o755);
  } catch {
    // Windows does not keep Unix executable bits.
  }
  return {schema: HOOK_SCHEMA, command: 'hook', action: 'installed', path: file, state: 'installed', installed: true};
}

export function removeHook(root) {
  const file = hookPath(root);
  const state = stateOf(readHook(file));
  if (state === 'foreign') {
    throw new ConfigError(`The pre-commit hook at ${file} was not installed by nidarium-verify; it was left unchanged`);
  }
  if (state === 'absent') {
    return {schema: HOOK_SCHEMA, command: 'hook', action: 'removed', path: file, state: 'absent', installed: false, removed: false};
  }
  fs.rmSync(file, {force: true});
  return {schema: HOOK_SCHEMA, command: 'hook', action: 'removed', path: file, state: 'absent', installed: false, removed: true};
}

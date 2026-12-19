import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {findingFingerprint} from './finding-identity.js';
import {NODE_SYNTAX_PROVIDER, STATIC_PLAN_SCHEMA, STATIC_SCHEMA} from './providers.js';

export {STATIC_SCHEMA};

const SUPPORTED = /\.(js|mjs|cjs)$/i;
const UNSUPPORTED = /\.(jsx|ts|tsx|mts|cts)$/i;

export function parseSyntaxFailure(output) {
  const lines = String(output).split(/\r?\n/);
  const locationIndex = lines.findIndex((line) => /^.+:(\d+)$/.test(line.trim()));
  if (locationIndex < 0) return null;
  const line = Number(/:(\d+)$/.exec(lines[locationIndex].trim())[1]);
  const messageLine = lines.map((entry) => entry.trim()).find((entry) => /^(SyntaxError|Error): /.test(entry));
  if (!messageLine) return null;
  let column = null;
  for (let index = locationIndex + 1; index < lines.length; index += 1) {
    if (/^(SyntaxError|Error): /.test(lines[index].trim())) break;
    if (/^ *\^/.test(lines[index])) {
      column = lines[index].indexOf('^') + 1;
      break;
    }
  }
  return {line, column, message: messageLine};
}

function compareFindings(left, right) {
  return left.path.localeCompare(right.path, 'en') ||
    (left.range?.start?.line ?? 0) - (right.range?.start?.line ?? 0) ||
    (left.range?.start?.column ?? 0) - (right.range?.start?.column ?? 0) ||
    left.message.localeCompare(right.message, 'en');
}

function compareIncomplete(left, right) {
  return left.path.localeCompare(right.path, 'en') || left.outcome.localeCompare(right.outcome, 'en');
}

export function planNodeSyntax({root, changes}) {
  const live = changes.filter((change) => change.status !== 'D').sort((left, right) => left.path.localeCompare(right.path, 'en'));
  const supported = [];
  const unsupported = [];
  for (const change of live) {
    if (SUPPORTED.test(change.path)) supported.push(change.path);
    else if (UNSUPPORTED.test(change.path)) unsupported.push(change.path);
  }
  const files = [];
  const missing = [];
  for (const file of supported) {
    if (fs.existsSync(path.join(root, file))) files.push(file);
    else missing.push(file);
  }
  const status = supported.length === 0 ? (unsupported.length > 0 ? 'unsupported' : 'no-files') : 'planned';
  const reason = status === 'unsupported'
    ? `${unsupported.length} changed JavaScript-family file(s) are not supported by node --check`
    : status === 'no-files' ? 'no changed JavaScript files' : null;
  return {
    schema: STATIC_PLAN_SCHEMA,
    command: 'syntax',
    mode: 'plan',
    provider: {
      id: NODE_SYNTAX_PROVIDER.id,
      version: NODE_SYNTAX_PROVIDER.version,
      category: NODE_SYNTAX_PROVIDER.category
    },
    status,
    reason,
    files,
    missing,
    unsupported
  };
}

export function runNodeSyntax({root, changes, command = process.execPath, timeoutSeconds = 30, spawn = spawnSync}) {
  const live = changes.filter((change) => change.status !== 'D').sort((left, right) => left.path.localeCompare(right.path, 'en'));
  const supported = [];
  const unsupported = [];
  for (const change of live) {
    if (SUPPORTED.test(change.path)) supported.push(change.path);
    else if (UNSUPPORTED.test(change.path)) unsupported.push(change.path);
  }

  const checked = [];
  const findings = [];
  const incomplete = [];
  let missingTool = null;

  for (const file of supported) {
    if (!fs.existsSync(path.join(root, file))) {
      incomplete.push({path: file, outcome: 'incomplete', detail: 'file is missing'});
      continue;
    }
    const result = spawn(command, ['--check', file], {
      cwd: root,
      encoding: 'utf8',
      timeout: timeoutSeconds * 1000,
      maxBuffer: 16 * 1024 * 1024
    });
    if (result.error) {
      if (result.error.code === 'ETIMEDOUT' || result.error.errno === 'ETIMEDOUT') {
        incomplete.push({path: file, outcome: 'incomplete', detail: `syntax check timed out after ${timeoutSeconds} s`});
        continue;
      }
      missingTool = `Cannot run ${command}: ${result.error.message}`;
      break;
    }
    checked.push(file);
    if (result.status === 0) continue;
    const parsed = parseSyntaxFailure(`${result.stdout ?? ''}${result.stderr ?? ''}`);
    if (parsed) {
      const finding = {
        provider: NODE_SYNTAX_PROVIDER.id,
        rule: 'syntax-error',
        severity: 'error',
        path: file,
        range: {start: {line: parsed.line, column: parsed.column}, end: null},
        message: parsed.message
      };
      finding.fingerprint = findingFingerprint(finding);
      findings.push(finding);
    } else {
      incomplete.push({
        path: file,
        outcome: 'parser-failure',
        detail: `node --check exited ${result.status ?? 'without a status'} without a parseable syntax error`
      });
    }
  }

  findings.sort(compareFindings);
  incomplete.sort(compareIncomplete);
  let status;
  let reason = null;
  if (missingTool) {
    status = 'missing-tool';
    reason = missingTool;
  } else if (incomplete.some((entry) => entry.outcome === 'parser-failure')) {
    status = 'parser-failure';
    reason = 'node --check output could not be parsed';
  } else if (incomplete.length > 0) {
    status = 'incomplete';
    reason = 'one or more syntax checks did not finish';
  } else if (findings.length > 0) {
    status = 'findings';
    reason = `${findings.length} syntax finding(s)`;
  } else if (unsupported.length > 0) {
    status = 'unsupported';
    reason = `${unsupported.length} changed JavaScript-family file(s) are not supported by node --check`;
  } else if (checked.length === 0) {
    status = 'no-files';
    reason = 'no changed JavaScript files';
  } else {
    status = 'passed';
  }

  return {
    schema: STATIC_SCHEMA,
    command: 'syntax',
    provider: {
      id: NODE_SYNTAX_PROVIDER.id,
      version: NODE_SYNTAX_PROVIDER.version,
      category: NODE_SYNTAX_PROVIDER.category
    },
    analyzer: {id: 'node', version: process.version},
    status,
    reason,
    checked,
    unsupported,
    findings,
    incomplete
  };
}

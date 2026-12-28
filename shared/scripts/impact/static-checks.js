import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {findingFingerprint} from './finding-identity.js';
import {matchesAny} from './glob.js';
import {CONFIGURED_STATIC_PROVIDER, STATIC_PLAN_SCHEMA, STATIC_SCHEMA} from './providers.js';
import {configuredCommandTool} from './runner.js';
import {isSafeRelative, normalizeRelative} from './util.js';

const LOCATION_LINE = /^((?:[A-Za-z]:)?[^:\n]+):(\d+)(?::(\d+))?:\s+(.+)$/;

function normalizeFindingPath(value, root) {
  let result = String(value).trim().replace(/\\/g, '/');
  if (/^[A-Za-z]:\//.test(result) || result.startsWith('/')) {
    if (!root) return null;
    result = path.relative(root, result).split(path.sep).join('/');
  }
  result = normalizeRelative(result);
  return isSafeRelative(result) ? result : null;
}

export function parseLocationFindings(output, {root = null} = {}) {
  const findings = [];
  for (const raw of String(output).split(/\r?\n/)) {
    const match = LOCATION_LINE.exec(raw.trim());
    if (!match) continue;
    const line = Number(match[2]);
    const column = match[3] === undefined ? null : Number(match[3]);
    if (!Number.isSafeInteger(line) || line <= 0) continue;
    if (column !== null && (!Number.isSafeInteger(column) || column <= 0)) continue;
    const file = normalizeFindingPath(match[1], root);
    if (!file) continue;
    findings.push({path: file, line, column, message: match[4].trim()});
  }
  return findings.sort((left, right) =>
    left.path.localeCompare(right.path, 'en') ||
    left.line - right.line ||
    (left.column ?? 0) - (right.column ?? 0) ||
    left.message.localeCompare(right.message, 'en'));
}

function compareFindings(left, right) {
  return left.path.localeCompare(right.path, 'en') ||
    (left.range?.start?.line ?? 0) - (right.range?.start?.line ?? 0) ||
    (left.range?.start?.column ?? 0) - (right.range?.start?.column ?? 0) ||
    left.rule.localeCompare(right.rule, 'en') ||
    left.message.localeCompare(right.message, 'en');
}

function compareIncomplete(left, right) {
  return String(left.path ?? '').localeCompare(String(right.path ?? ''), 'en') ||
    String(left.check ?? '').localeCompare(String(right.check ?? ''), 'en') ||
    left.outcome.localeCompare(right.outcome, 'en') ||
    left.detail.localeCompare(right.detail, 'en');
}

function liveChanges(changes) {
  return changes.filter((change) => change.status !== 'D').sort((left, right) => left.path.localeCompare(right.path, 'en'));
}

function selectChecks({root, changes, checks}) {
  const live = liveChanges(changes);
  const planned = [];
  const scopeExpansions = [];
  let matchedAny = false;
  for (const check of checks) {
    const matched = live.filter((change) => matchesAny(change.path, check.files)).map((change) => change.path);
    if (matched.length === 0) continue;
    matchedAny = true;
    const files = [];
    const missing = [];
    for (const file of matched) {
      if (fs.existsSync(path.join(root, file))) files.push(file);
      else missing.push(file);
    }
    if (files.length > 0 && !check.command.slice(1).includes('{files}')) {
      scopeExpansions.push({check: check.id, reason: 'command has no {files} token; runs on the whole project'});
    }
    planned.push({check, files, missing});
  }
  const unsupported = live.length > 0 && !matchedAny ? live.map((change) => change.path) : [];
  scopeExpansions.sort((left, right) => left.check.localeCompare(right.check, 'en'));
  return {planned, unsupported, scopeExpansions};
}

export function planConfiguredStatic({root, changes, checks}) {
  const selection = selectChecks({root, changes, checks});
  const {unsupported, scopeExpansions} = selection;
  const planned = selection.planned.map(({check, files, missing}) => ({
    id: check.id,
    category: check.category,
    command: [...check.command],
    files,
    missing
  }));
  const status = unsupported.length > 0 ? 'unsupported' : planned.length === 0 ? 'no-files' : 'planned';
  const reason = status === 'unsupported'
    ? `no configured static check matches ${unsupported.length} changed file(s)`
    : status === 'no-files' ? 'no changed files' : `${planned.length} configured check(s) planned`;
  return {
    schema: STATIC_PLAN_SCHEMA,
    command: 'static',
    mode: 'plan',
    provider: {
      id: CONFIGURED_STATIC_PROVIDER.id,
      version: CONFIGURED_STATIC_PROVIDER.version,
      category: CONFIGURED_STATIC_PROVIDER.category
    },
    status,
    reason,
    checks: planned,
    unsupported,
    scope_expansions: scopeExpansions
  };
}

export function runConfiguredStatic({root, changes, checks, timeoutSeconds = 30, spawn = spawnSync}) {
  const {planned, unsupported, scopeExpansions} = selectChecks({root, changes, checks});
  const checked = new Set();
  const tools = {};
  const findings = [];
  const incomplete = [];
  let missingTool = null;

  for (const {check, files: existing, missing} of planned) {
    for (const file of missing) {
      incomplete.push({path: file, check: check.id, outcome: 'incomplete', detail: 'file is missing'});
    }
    if (existing.length === 0) continue;
    tools[check.id] = configuredCommandTool(check.command, {versionCommand: check.version_command});
    const command = check.command[0];
    const args = check.command.slice(1).flatMap((token) => token === '{files}' ? existing : [token]);
    const result = spawn(command, args, {
      cwd: root,
      encoding: 'utf8',
      timeout: timeoutSeconds * 1000,
      maxBuffer: 16 * 1024 * 1024
    });
    if (result.error) {
      if (result.error.code === 'ETIMEDOUT' || result.error.errno === 'ETIMEDOUT') {
        incomplete.push({
          path: null,
          check: check.id,
          outcome: 'incomplete',
          detail: `static check timed out after ${timeoutSeconds} s`
        });
        continue;
      }
      missingTool = `Cannot run ${command}: ${result.error.message}`;
      break;
    }
    for (const file of existing) checked.add(file);
    const parsed = parseLocationFindings(`${result.stdout ?? ''}${result.stderr ?? ''}`, {root});
    for (const entry of parsed) {
      const finding = {
        provider: CONFIGURED_STATIC_PROVIDER.id,
        rule: check.id,
        severity: 'error',
        path: entry.path,
        range: {start: {line: entry.line, column: entry.column}, end: null},
        message: entry.message
      };
      finding.fingerprint = findingFingerprint(finding);
      findings.push(finding);
    }
    if (result.status !== 0 && parsed.length === 0) {
      incomplete.push({
        path: null,
        check: check.id,
        outcome: 'parser-failure',
        detail: `${check.id} exited ${result.status ?? 'without a status'} without parseable findings`
      });
    }
  }

  findings.sort(compareFindings);
  incomplete.sort(compareIncomplete);
  const checkedList = [...checked].sort((left, right) => left.localeCompare(right, 'en'));
  let status;
  let reason = null;
  if (missingTool) {
    status = 'missing-tool';
    reason = missingTool;
  } else if (incomplete.some((entry) => entry.outcome === 'parser-failure')) {
    status = 'parser-failure';
    reason = 'static check output could not be parsed';
  } else if (incomplete.length > 0) {
    status = 'incomplete';
    reason = 'one or more static checks did not finish';
  } else if (findings.length > 0) {
    status = 'findings';
    reason = `${findings.length} static finding(s)`;
  } else if (unsupported.length > 0) {
    status = 'unsupported';
    reason = `no configured static check matches ${unsupported.length} changed file(s)`;
  } else if (checkedList.length === 0) {
    status = 'no-files';
    reason = 'no changed files';
  } else {
    status = 'passed';
  }

  return {
    schema: STATIC_SCHEMA,
    command: 'static',
    provider: {
      id: CONFIGURED_STATIC_PROVIDER.id,
      version: CONFIGURED_STATIC_PROVIDER.version,
      category: CONFIGURED_STATIC_PROVIDER.category
    },
    status,
    reason,
    checked: checkedList,
    tools,
    unsupported,
    findings,
    incomplete,
    scope_expansions: scopeExpansions
  };
}

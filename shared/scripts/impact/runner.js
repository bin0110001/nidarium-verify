import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {summarizeNodeSuite} from '../node-tap-summary.js';
import {redactLog} from '../log-redaction.js';
import {parseJUnit} from './junit.js';
import {parseTrxReport, trxVerdict} from './trx.js';
import {findPython} from './python.js';
import {findCargo} from '../tool-discovery.js';

const CHUNK_SIZE = 100;

function chunks(values, size) {
  const result = [];
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size));
  return result;
}

function timeoutMs(config, component, override) {
  const seconds = override ?? component.timeout_seconds ?? config.execution.timeout_seconds;
  return seconds * 1000;
}

const versionProbes = new Map();

function probeVersion(command, args, pattern = null) {
  const key = JSON.stringify([command, ...args]);
  if (versionProbes.has(key)) return versionProbes.get(key);
  const probe = spawnSync(command, args, {encoding: 'utf8', timeout: 15000, windowsHide: true});
  let version = null;
  if (!probe.error && probe.status === 0) {
    const lines = String(probe.stdout ?? '').split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean);
    const line = pattern ? lines.find((entry) => pattern.test(entry)) : lines[0];
    if (line) version = pattern ? pattern.exec(line)?.[1] ?? null : line;
  }
  const result = {version, started: !probe.error};
  versionProbes.set(key, result);
  return result;
}

function output(result, env, limit) {
  return redactLog(`${result.stdout ?? ''}${result.stderr ?? ''}`, env).slice(-limit);
}

// Node TAP prints a failed test title and, in its diagnostic block, a location
// such as C:\\repo\\tests\\a.test.js:4:1. Turn the location into a repository
// path so the name identifies the test file and a regression case can be
// inferred later. A failure without a location keeps its title alone.
function relativeTestFile(location, root) {
  let value = location;
  if (value.startsWith('file://')) {
    try {
      value = fileURLToPath(value);
    } catch {
      return null;
    }
  } else {
    value = value.replace(/\\\\/g, '\\');
  }
  value = value.replace(/:\d+:\d+$/, '');
  if (!path.isAbsolute(value)) return null;
  const relative = path.relative(root, value).split(path.sep).join('/');
  return relative.startsWith('..') ? null : relative;
}

function tapFailures(tap, root, testFiles, todo) {
  const failures = [];
  let current = null;
  for (const line of tap.split(/\r?\n/)) {
    const failed = /^[ \t]*not ok \d+ - (.+)$/.exec(line);
    if (failed) {
      if (todo > 0 && / # TODO(?:\s|$)/.test(failed[1])) {
        todo--;
        current = null;
        continue;
      }
      current = {title: failed[1].trim(), location: null};
      failures.push(current);
      continue;
    }
    if (/^[ \t]*(?:ok \d+ - |1\.\.\d+)/.test(line)) {
      current = null;
      continue;
    }
    if (current && !current.location) {
      const match = /^[ \t]*location: '(.+)'[ \t]*$/.exec(line);
      if (match) current.location = match[1];
    }
  }
  const names = new Set();
  for (const failure of failures) {
    const file = failure.location ? relativeTestFile(failure.location, root) : null;
    // A failure in an imported helper names the helper, not the test. Keep the
    // plain title then, so the evidence never points at a source file.
    names.add(file && testFiles.includes(file) ? `${file} :: ${failure.title}` : failure.title);
  }
  return names;
}

function pytestFailures(text) {
  const names = new Set();
  for (const match of text.matchAll(/^(?:FAILED|ERROR) (\S+)/gm)) names.add(match[1]);
  return names;
}

// REQ-QA-008. A clean exit cannot override a failed suite or assertion.
// Older summary-only reports omit testResults. When present it must reconcile.
function jsonReportVerdict(report, root, exit) {
  const failures = new Set();
  const count = value => Number.isSafeInteger(value) && value >= 0;
  const optional = key => Object.hasOwn(report, key) ? report[key] : 0;
  const {numTotalTests: tests, numPassedTests: passed, numFailedTests: failed,
    numPendingTests: pending} = report;
  const todo = optional('numTodoTests');
  const suiteFailures = optional('numFailedTestSuites');
  const runtimeErrors = optional('numRuntimeErrorTestSuites');
  const validCounts = [tests, passed, failed, pending, todo].every(count) &&
    tests === passed + failed + pending + todo;
  const counts = validCounts ? {tests, passed, failed, skipped: pending + todo} : null;
  let incomplete = !validCounts || report.success !== true || !count(suiteFailures) ||
    !count(runtimeErrors) || (Object.hasOwn(report, 'wasInterrupted') && report.wasInterrupted !== false);
  let failure = report.success === false || (count(failed) && failed > 0) ||
    (count(suiteFailures) && suiteFailures > 0) || (count(runtimeErrors) && runtimeErrors > 0);
  if (Object.hasOwn(report, 'testResults')) {
    const observed = {passed: 0, failed: 0, pending: 0, todo: 0};
    const suites = report.testResults;
    if (!Array.isArray(suites)) incomplete = true;
    for (const suite of Array.isArray(suites) ? suites : []) {
      if (suite?.status === 'failed') failure = true;
      if (!Array.isArray(suite?.assertionResults)) {
        incomplete = true;
        continue;
      }
      const file = typeof suite.name === 'string'
        ? path.relative(root, suite.name).split(path.sep).join('/') : null;
      for (const assertion of suite.assertionResults) {
        const status = assertion?.status === 'skipped' ? 'pending' : assertion?.status;
        if (typeof status !== 'string' || !Object.hasOwn(observed, status)) {
          incomplete = true;
          continue;
        }
        observed[status]++;
        if (status !== 'failed') continue;
        failure = true;
        const title = [assertion.fullName, assertion.title].find(value => typeof value === 'string') ?? 'unnamed test';
        failures.add(file ? `${file} :: ${title}` : title);
      }
    }
    if (observed.passed !== passed || observed.failed !== failed ||
        observed.pending !== pending || observed.todo !== todo) incomplete = true;
  }
  let status;
  if (exit === null || report.wasInterrupted === true) status = 'incomplete';
  else if (exit !== 0 || failure) status = 'failed';
  else if (incomplete) status = 'incomplete';
  else status = tests === 0 ? 'no-tests-discovered' : 'passed';
  return {status, counts, failures};
}

// REQ-QA-008. Reconcile final per-project verdicts, not individual retry attempts.
function playwrightVerdict(report, exit) {
  const {expected, flaky, unexpected, skipped} = report.stats ?? {};
  const valid = [expected, flaky, unexpected, skipped].every(n => Number.isSafeInteger(n) && n >= 0);
  const tests = valid ? expected + flaky + unexpected + skipped : null;
  const counts = Number.isSafeInteger(tests)
    ? {tests, passed: expected + flaky, failed: unexpected, skipped} : null;
  const failures = new Set();
  let incomplete = !counts;
  function list(value) {
    if (Array.isArray(value)) return value;
    incomplete = true;
    return [];
  }
  const errors = report.errors === undefined ? [] : list(report.errors);
  if (report.suites !== undefined) {
    const observed = {expected: 0, flaky: 0, unexpected: 0, skipped: 0};
    const pending = list(report.suites).map(suite => ({suite}));
    while (pending.length) {
      const {suite, parent} = pending.pop();
      if (!suite || typeof suite !== 'object' || Array.isArray(suite)) {
        incomplete = true;
        continue;
      }
      const file = typeof suite.file === 'string' ? suite.file : parent;
      if (suite.suites !== undefined) {
        for (const child of list(suite.suites)) pending.push({suite: child, parent: file});
      }
      if (suite.specs === undefined && suite.suites !== undefined) continue;
      for (const spec of list(suite.specs)) {
        let failed = spec?.ok === false;
        const cases = list(spec?.tests);
        if (typeof spec?.ok !== 'boolean' || !cases.length) incomplete = true;
        for (const item of cases) {
          const status = item?.status;
          if (typeof status !== 'string' || !Object.hasOwn(observed, status)) {
            incomplete = true;
            continue;
          }
          observed[status]++;
          if (status === 'unexpected') failed = true;
          if (item.results !== undefined && status !== 'skipped') {
            const last = list(item.results).at(-1)?.status;
            if (last === 'interrupted' || !last) incomplete = true;
            else if (status !== 'unexpected' && last !== item.expectedStatus) incomplete = true;
          }
        }
        if (failed) {
          const title = typeof spec.title === 'string' ? spec.title : 'unnamed test';
          failures.add(file ? `${file} :: ${title}` : title);
        }
      }
    }
    if (Object.keys(observed).some(key => observed[key] !== report.stats?.[key])) incomplete = true;
  }
  let status;
  if (exit === null) status = 'incomplete';
  else if (exit !== 0 || errors.length || failures.size || (Number.isSafeInteger(unexpected) && unexpected > 0)) status = 'failed';
  else if (incomplete) status = 'incomplete';
  else status = tests === 0 ? 'no-tests-discovered' : 'passed';
  return {status, counts, failures};
}

// REQ-VIMP-007: only a single terminal pytest summary can establish success.
function pytestSummary(line) {
  const trimmed = line.trim();
  const text = trimmed.startsWith('=') && trimmed.endsWith('=')
    ? trimmed.replace(/^=+|=+$/g, '').trim() : trimmed;
  const timed = /^(.+?) in \d+(?:\.\d+)?s(?: \(\d+:\d+:\d+\))?$/.exec(text);
  if ((timed?.[1] ?? text) === 'no tests ran') return {counts: {}, total: 0, empty: true};
  if (!timed) return null;

  const counts = {};
  for (const field of timed[1].split(/,\s*/)) {
    const match = /^(\d+) (passed|failed|errors?|skipped|xfailed|xpassed|warnings?|deselected|rerun)$/.exec(field);
    if (!match) return null;
    const key = ({error: 'errors', warning: 'warnings'})[match[2]] ?? match[2];
    const count = Number(match[1]);
    if (!Number.isSafeInteger(count) || Object.hasOwn(counts, key)) return null;
    counts[key] = count;
  }
  const total = ['passed', 'failed', 'errors', 'skipped', 'xfailed', 'xpassed']
    .reduce((sum, key) => sum + (counts[key] ?? 0), 0);
  return Number.isSafeInteger(total) ? {counts, total, empty: false} : null;
}

export function parsePytest(text) {
  let terminal = null;
  let summaries = 0;
  let collected = null;
  let failed = false;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const collection = /^collected (\d+) items?\b/.exec(line.trim());
    if (collection) collected = Number(collection[1]);
    terminal = pytestSummary(line);
    if (terminal) summaries++;
    if (terminal?.counts.failed || terminal?.counts.errors || /^(?:FAILED|ERROR) \S+/.test(line)) failed = true;
  }
  const found = summaries === 1 && terminal !== null &&
    (collected === null || (Number.isSafeInteger(collected) &&
      collected === terminal.total + (terminal.counts.deselected ?? 0)));
  return {found, failed, counts: found ? terminal.counts : {}, total: found ? terminal.total : null,
    empty: found && terminal.empty, summaries};
}

function pytestStatus(exit, parsed) {
  if (parsed.failed || (Number.isInteger(exit) && exit !== 0 && exit !== 5)) return 'failed';
  if (exit === 5) {
    return parsed.summaries === 0 || parsed.total === 0 ? 'no-tests-discovered' : 'incomplete';
  }
  if (exit !== 0 || !parsed.found) return 'incomplete';
  if (parsed.empty) return 'no-tests-discovered';
  return parsed.total > 0 ? 'passed' : 'incomplete';
}

function spawn(root, command, args, {timeout, env, maxOutput}) {
  const started = performance.now();
  // A nested invocation inherits the outer Node test-runner context. Remove it
  // so the selected suite produces its own complete TAP summary.
  const childEnv = {...env};
  delete childEnv.NODE_TEST_CONTEXT;
  const result = spawnSync(command, args, {
    cwd: root,
    env: childEnv,
    encoding: 'utf8',
    timeout,
    maxBuffer: Math.max(maxOutput * 4, 16 * 1024 * 1024),
    shell: false,
    windowsHide: true
  });
  return {
    result,
    duration_ms: Math.round(performance.now() - started),
    timed_out: result.error?.code === 'ETIMEDOUT',
    output: output(result, env, maxOutput)
  };
}

// REQ-QA-008. Node counts TODO cases separately from passes and skips.
function nodeVerdict(tap, exit, root, chunk) {
  const summary = summarizeNodeSuite({status: exit, tap});
  const {tests, pass, fail, cancelled, skipped} = summary.counts;
  const todos = [...tap.matchAll(/^# todo\b(.*)$/gm)];
  const todo = todos.length === 0 ? 0
    : todos.length === 1 && /^ \d+$/.test(todos[0][1]) ? Number(todos[0][1]) : null;
  summary.counts.todo = Number.isSafeInteger(todo) ? todo : null;
  const failures = tapFailures(tap, root, chunk, todo);
  for (const name of summary.cancelledTests) failures.add(name);
  let status;
  if (exit === null || Object.values(summary.counts).includes(null)) status = 'incomplete';
  else if (summary.failed || failures.size) status = 'failed';
  else if (tests !== pass + fail + cancelled + skipped + todo) status = 'incomplete';
  else status = tests === 0 ? 'no-tests-discovered' : 'passed';
  return {summary, status, failures};
}

function nodeRun({root, config, component, tests, timeout, env}) {
  const runs = [];
  const counts = {tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0};
  const failedNames = new Set();
  let failed = false;
  let incomplete = false;
  let reason = null;
  for (const chunk of chunks(tests, CHUNK_SIZE)) {
    const execution = spawn(root, process.execPath, ['--test', ...chunk], {timeout, env, maxOutput: config.execution.max_output_bytes});
    if (execution.result.error || execution.timed_out) {
      incomplete = true;
      reason = execution.timed_out ? 'Node test run timed out' : `Node test run failed to start: ${execution.result.error?.message ?? 'unknown error'}`;
      runs.push({tests: chunk.length, status: 'incomplete', duration_ms: execution.duration_ms, output: execution.output});
      continue;
    }
    const {summary, status, failures} = nodeVerdict(execution.result.stdout ?? '', execution.result.status, root, chunk);
    for (const name of failures) failedNames.add(name);
    for (const key of Object.keys(counts)) counts[key] += summary.counts[key] ?? 0;
    if (status === 'failed') failed = true;
    if (status === 'incomplete') incomplete = true;
    runs.push({
      tests: chunk.length,
      status,
      exit_code: execution.result.status,
      counts: summary.counts,
      detail: summary.detail,
      duration_ms: execution.duration_ms,
      output: execution.output
    });
  }
  if (counts.tests > 0 && runs.some(run => run.status === 'no-tests-discovered')) {
    incomplete = true;
    reason ??= 'only some Node chunks discovered tests';
  }
  return {
    adapter: 'node',
    command: [process.execPath, '--test', '...'],
    status: failed ? 'failed' : incomplete ? 'incomplete' : counts.tests === 0 ? 'no-tests-discovered' : 'passed',
    counts,
    failed_tests: [...failedNames],
    reason: failed ? 'selected Node tests failed' : incomplete ? reason ?? 'incomplete or contradictory Node TAP summary' : null,
    runs,
    duration_ms: runs.reduce((sum, run) => sum + run.duration_ms, 0)
  };
}

function pytestRun({root, toolRoot, config, component, tests, timeout, env}) {
  const interpreter = findPython({root: toolRoot ?? root, config, env});
  if (!interpreter) {
    return {adapter: 'pytest', status: 'incomplete', reason: 'Python interpreter was not found', runs: [], counts: {}, duration_ms: 0};
  }
  const base = component.command
    ? component.command
    : [interpreter.command, ...interpreter.args, '-m', 'pytest'];
  const runs = [];
  const counts = {passed: 0, failed: 0, errors: 0, skipped: 0, tests: 0};
  const failedNames = new Set();
  let reason = null;
  for (const chunk of chunks(tests, CHUNK_SIZE)) {
    const args = base.includes('{tests}')
      ? base.flatMap((token) => token === '{tests}' ? chunk : [token])
      : [...base, '-p', 'no:cacheprovider', '--color=no', '-q', ...chunk];
    const execution = spawn(root, args[0], args.slice(1), {
      timeout,
      env: {...env, PYTHONDONTWRITEBYTECODE: '1'},
      maxOutput: config.execution.max_output_bytes
    });
    if (execution.result.error || execution.timed_out) {
      counts.tests = null;
      reason = execution.timed_out ? 'pytest run timed out' : `pytest failed to start: ${execution.result.error?.message ?? 'unknown error'}`;
      runs.push({tests: chunk.length, status: 'incomplete', duration_ms: execution.duration_ms, output: execution.output});
      continue;
    }
    // Inspect the complete capture before redaction and display truncation.
    const text = [execution.result.stdout, execution.result.stderr].join('\n');
    const parsed = parsePytest(text);
    for (const name of pytestFailures(text)) failedNames.add(name);
    for (const [key, value] of Object.entries(parsed.counts)) counts[key] = (counts[key] ?? 0) + value;
    const status = pytestStatus(execution.result.status, parsed);
    const total = parsed.total ?? (status === 'no-tests-discovered' ? 0 : null);
    if (counts.tests !== null) {
      counts.tests = total !== null && Number.isSafeInteger(counts.tests + total) ? counts.tests + total : null;
    }
    runs.push({
      tests: chunk.length, status, exit_code: execution.result.status,
      counts: {...parsed.counts, tests: total},
      duration_ms: execution.duration_ms, output: execution.output
    });
  }
  const failed = runs.some(run => run.status === 'failed');
  const empty = runs.filter(run => run.status === 'no-tests-discovered').length;
  const incomplete = runs.some(run => run.status === 'incomplete') || counts.tests === null ||
    (empty > 0 && empty < runs.length);
  if (empty > 0 && empty < runs.length) reason ??= 'only some pytest chunks discovered tests';
  return {
    adapter: 'pytest',
    command: base,
    status: failed ? 'failed' : incomplete ? 'incomplete' : empty ? 'no-tests-discovered' : 'passed',
    counts,
    failed_tests: [...failedNames],
    reason: failed ? 'selected pytest tests failed' : incomplete ? reason ?? 'incomplete or contradictory pytest summary' : null,
    runs,
    duration_ms: runs.reduce((sum, run) => sum + run.duration_ms, 0)
  };
}

function resolveNodeToolInfo(root, name) {
  const manifestPath = path.join(root, 'node_modules', name, 'package.json');
  if (!fs.existsSync(manifestPath)) return null;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return null;
  }
  const entries = manifest.bin && typeof manifest.bin === 'object' ? Object.values(manifest.bin) : [];
  const bin = typeof manifest.bin === 'string'
    ? manifest.bin
    : (manifest.bin?.[name] ?? entries.find((value) => typeof value === 'string'));
  if (!bin) return null;
  const script = path.resolve(path.dirname(manifestPath), bin);
  if (!fs.existsSync(script)) return null;
  return {
    script,
    version: typeof manifest.version === 'string' && manifest.version.trim() !== '' ? manifest.version : null
  };
}

export function resolveNodeTool(root, name) {
  return resolveNodeToolInfo(root, name)?.script ?? null;
}

function jsonReportRun({root, toolRoot, config, component, tests, timeout, env}) {
  const name = component.adapter;
  const playwright = name === 'playwright';
  const tool = playwright ? '@playwright/test' : name;
  const script = resolveNodeTool(toolRoot ?? root, tool);
  if (!script) {
    return {adapter: name, status: 'incomplete', reason: `${tool} is not installed in node_modules`, runs: [], counts: {}, duration_ms: 0};
  }
  const runs = [];
  const counts = {tests: 0, passed: 0, failed: 0, skipped: 0};
  const failedNames = new Set();
  let failed = false;
  let incomplete = false;
  let reason = null;
  for (const chunk of chunks(tests, CHUNK_SIZE)) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), `nidarium-verify-${name}-`));
    const reportPath = path.join(directory, 'report.json');
    const nodePath = [path.join(toolRoot ?? root, 'node_modules'), env.NODE_PATH].filter(Boolean).join(path.delimiter);
    let args;
    if (playwright) args = [script, 'test', '--reporter=json', ...chunk];
    else if (name === 'vitest') args = [script, 'run', '--reporter=json', `--outputFile=${reportPath}`, ...chunk];
    else args = [script, '--json', `--outputFile=${reportPath}`, '--runTestsByPath', '--ci', ...chunk];
    const execution = spawn(root, process.execPath, args, {
      timeout,
      env: playwright ? {...env, PLAYWRIGHT_JSON_OUTPUT_NAME: reportPath, NODE_PATH: nodePath} : env,
      maxOutput: config.execution.max_output_bytes
    });
    let report = null;
    try {
      if (fs.existsSync(reportPath)) report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    } catch {
      report = null;
    } finally {
      fs.rmSync(directory, {recursive: true, force: true});
    }
    if (execution.result.error || execution.timed_out) {
      incomplete = true;
      reason = execution.timed_out ? `${name} run timed out` : `${name} failed to start: ${execution.result.error?.message ?? 'unknown error'}`;
      runs.push({tests: chunk.length, status: 'incomplete', duration_ms: execution.duration_ms, output: execution.output});
      continue;
    }
    if (!report) {
      incomplete = true;
      reason = reason ?? `${name} produced no JSON report`;
      runs.push({tests: chunk.length, status: 'incomplete', exit_code: execution.result.status, duration_ms: execution.duration_ms, output: execution.output});
      continue;
    }
    const verdict = playwright
      ? playwrightVerdict(report, execution.result.status)
      : jsonReportVerdict(report, root, execution.result.status);
    for (const title of verdict.failures) failedNames.add(title);
    if (verdict.counts) {
      for (const key of Object.keys(counts)) {
        const sum = counts[key] + verdict.counts[key];
        if (counts[key] === null || !Number.isSafeInteger(sum)) {
          counts[key] = null;
          incomplete = true;
          reason ??= `${name} report totals exceed the safe integer range`;
        } else counts[key] = sum;
      }
    }
    if (verdict.status === 'failed') failed = true;
    if (verdict.status === 'incomplete') incomplete = true;
    runs.push({
      tests: chunk.length,
      status: verdict.status,
      exit_code: execution.result.status,
      counts: verdict.counts,
      duration_ms: execution.duration_ms,
      output: execution.output
    });
  }
  if (counts.tests > 0 && runs.some(run => run.status === 'no-tests-discovered')) {
    incomplete = true;
    reason ??= `only some ${name} chunks discovered tests`;
  }
  return {
    adapter: name,
    command: playwright ? [process.execPath, script, 'test', '--reporter=json', '...'] : [process.execPath, script, '...'],
    status: failed ? 'failed' : incomplete ? 'incomplete' : runs.every((run) => run.status === 'no-tests-discovered') ? 'no-tests-discovered' : 'passed',
    counts,
    failed_tests: [...failedNames],
    reason: failed ? `selected ${name} tests failed` : incomplete ? reason ?? `${name} output had no usable report` : null,
    runs,
    duration_ms: runs.reduce((sum, run) => sum + run.duration_ms, 0)
  };
}

export {parseTrxReport};

export function parseTrx(text) {
  return parseTrxReport(text).counts;
}

function dotnetRun({root, config, component, tests, timeout, env}) {
  const base = config.execution.dotnet ?? (env.NIDARIUM_VERIFY_DOTNET ? [env.NIDARIUM_VERIFY_DOTNET] : ['dotnet']);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nidarium-verify-dotnet-'));
  const execution = spawn(root, base[0], [...base.slice(1), 'test', component.project, '--results-directory', directory, '--logger', 'trx;LogFileName=report.trx'], {
    timeout,
    env: {...env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1'},
    maxOutput: config.execution.max_output_bytes
  });
  let trx = null;
  try {
    const reportPath = path.join(directory, 'report.trx');
    if (fs.existsSync(reportPath)) trx = fs.readFileSync(reportPath, 'utf8');
  } catch {
    trx = null;
  } finally {
    fs.rmSync(directory, {recursive: true, force: true});
  }
  const command = [...base, 'test', component.project, '--logger', 'trx', '...'];
  if (execution.result.error || execution.timed_out) {
    return {
      adapter: 'dotnet',
      command,
      status: 'incomplete',
      reason: execution.timed_out
        ? 'dotnet test run timed out'
        : execution.result.error?.code === 'ENOENT'
          ? `dotnet command was not found (${base[0]}); install the .NET SDK or set execution.dotnet`
          : `dotnet test failed to start: ${execution.result.error?.message ?? 'unknown error'}`,
      runs: [{tests: tests.length, status: 'incomplete', duration_ms: execution.duration_ms, output: execution.output}],
      counts: {},
      duration_ms: execution.duration_ms
    };
  }
  if (!trx) {
    return {
      adapter: 'dotnet',
      command,
      status: 'incomplete',
      reason: 'dotnet test produced no TRX report',
      runs: [{tests: tests.length, status: 'incomplete', exit_code: execution.result.status, duration_ms: execution.duration_ms, output: execution.output}],
      counts: {},
      duration_ms: execution.duration_ms
    };
  }
  const {counts, status, failed} = trxVerdict(trx, execution.result.status);
  return {
    adapter: 'dotnet',
    command,
    status,
    failed_tests: failed,
    reason: status === 'failed' ? 'selected .NET tests failed'
      : status === 'incomplete' ? 'incomplete or contradictory TRX report'
      : status === 'no-tests-discovered' ? 'the TRX report has no test results' : null,
    runs: [{
      tests: tests.length,
      status,
      exit_code: execution.result.status,
      counts,
      duration_ms: execution.duration_ms,
      output: execution.output
    }],
    counts,
    duration_ms: execution.duration_ms
  };
}

// REQ-QA-008. Cargo can run several targets, including empty doctests.
export function parseCargo(text) {
  const counts = {tests: 0, passed: 0, failed: 0, skipped: 0};
  const failed = [];
  let summaries = 0;
  let collected = null;
  let incomplete = false;
  let failure = false;
  let observedPasses = 0, observedSkips = 0, pendingCase = false;
  for (const line of text.split(/\r?\n/)) {
    const start = /^running (\d+) tests?$/.exec(line);
    if (start) {
      if (collected !== null || pendingCase) incomplete = true;
      collected = Number(start[1]);
      continue;
    }
    const verdict = /^test (.+) \.\.\. (FAILED|ok|ignored(?:, .*)?)$/.exec(line);
    if (verdict) {
      pendingCase = true;
      if (verdict[2] === 'FAILED') failed.push(verdict[1]);
      else if (verdict[2] === 'ok') observedPasses++;
      else observedSkips++;
      continue;
    }
    if (!line.startsWith('test result:')) continue;
    const summary = /^test result: (ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored; (\d+) measured; (\d+) filtered out(?:; finished in \d+(?:\.\d+)?s)?$/.exec(line);
    if (!summary) {
      incomplete = true;
      continue;
    }
    const [passed, failures, skipped, measured, filtered] = summary.slice(2).map(Number);
    const total = passed + failures + skipped;
    summaries++;
    if (summary[1] === 'FAILED' || failures > 0) failure = true;
    if (collected !== null && collected !== total + measured) incomplete = true;
    // Terse output can omit case lines, but observed verdicts must fit the summary.
    if (observedPasses > passed || observedSkips > skipped) incomplete = true;
    collected = null;
    observedPasses = observedSkips = 0;
    pendingCase = false;
    if (![total + measured, filtered, counts.tests + total].every(Number.isSafeInteger)) {
      incomplete = true;
      continue;
    }
    counts.tests += total;
    counts.passed += passed;
    counts.failed += failures;
    counts.skipped += skipped;
  }
  return {counts, summaries, failed, failure: failure || failed.length > 0,
    incomplete: incomplete || collected !== null || pendingCase};
}

function cargoRun({root, config, component, tests, timeout, env}) {
  const base = config.execution.cargo ?? (() => {
    const cargo = findCargo({env});
    return cargo ? [cargo] : null;
  })();
  if (!base) {
    return {
      adapter: 'cargo',
      status: 'incomplete',
      reason: 'cargo command was not found (tried CARGO, PATH and CARGO_HOME); install Rust or set execution.cargo',
      runs: [],
      counts: {},
      duration_ms: 0
    };
  }
  const command = [...base, 'test', '--manifest-path', component.project, '--no-fail-fast'];
  const execution = spawn(root, command[0], command.slice(1), {
    timeout,
    env: {...env, CARGO_TERM_COLOR: 'never'},
    maxOutput: config.execution.max_output_bytes
  });
  if (execution.result.error || execution.timed_out) {
    return {
      adapter: 'cargo',
      command,
      status: 'incomplete',
      reason: execution.timed_out
        ? 'cargo test run timed out'
        : execution.result.error?.code === 'ENOENT'
          ? `cargo command was not found (${base[0]}); install Rust or set execution.cargo`
          : `cargo test failed to start: ${execution.result.error?.message ?? 'unknown error'}`,
      runs: [{tests: tests.length, status: 'incomplete', duration_ms: execution.duration_ms, output: execution.output}],
      counts: {},
      duration_ms: execution.duration_ms
    };
  }
  // The redacted display tail can omit earlier targets. Only stdout supplies
  // libtest summaries, while Cargo itself reports errors on stderr.
  const parsed = parseCargo(execution.result.stdout ?? '');
  if (parsed.summaries === 0) {
    return {
      adapter: 'cargo',
      command,
      status: 'incomplete',
      reason: 'cargo test produced no result summary',
      runs: [{tests: tests.length, status: 'incomplete', exit_code: execution.result.status, duration_ms: execution.duration_ms, output: execution.output}],
      counts: {},
      duration_ms: execution.duration_ms
    };
  }
  const cargoError = /^error(?:\[E\d+\])?:/m.test(execution.result.stderr ?? '');
  let status;
  if (execution.result.status === null) status = 'incomplete';
  else if (parsed.failure || cargoError || execution.result.status !== 0) status = 'failed';
  else if (parsed.incomplete) status = 'incomplete';
  else status = parsed.counts.tests === 0 ? 'no-tests-discovered' : 'passed';
  return {
    adapter: 'cargo',
    command,
    status,
    failed_tests: parsed.failed.map(name => redactLog(name, env)),
    reason: status === 'failed' ? 'selected cargo tests failed'
      : status === 'incomplete' ? 'incomplete or contradictory cargo summary'
      : status === 'no-tests-discovered' ? 'cargo reported no tests' : null,
    runs: [{
      tests: tests.length,
      status,
      exit_code: execution.result.status,
      counts: parsed.counts,
      duration_ms: execution.duration_ms,
      output: execution.output
    }],
    counts: parsed.counts,
    duration_ms: execution.duration_ms
  };
}

export {parseJUnit};

function junitReport(directory) {
  try {
    const reports = fs.readdirSync(directory, {recursive: true})
      .filter(entry => path.basename(entry) === 'results.xml');
    if (reports.length !== 1) return null;
    return fs.readFileSync(path.join(directory, reports[0]), 'utf8');
  } catch {
    return null;
  }
}

function godotRun({root, config, component, tests, timeout, env, staged = false}) {
  const base = config.execution.godot ?? (env.GODOT ? [env.GODOT] : ['godot']);
  const projectFile = path.join(root, component.project);
  if (!fs.existsSync(projectFile)) {
    return {adapter: 'godot', status: 'incomplete', reason: `Godot project file was not found: ${component.project}`, runs: [], counts: {}, duration_ms: 0};
  }
  const projectDirectory = path.dirname(projectFile);
  const resPath = (file) => {
    const relative = path.relative(projectDirectory, path.join(root, file));
    if (relative.startsWith('..') || path.isAbsolute(relative)) return null;
    return `res://${relative.split(path.sep).join('/')}`;
  };
  const suiteArgs = [];
  for (const file of tests) {
    const suite = resPath(file);
    if (!suite) {
      return {adapter: 'godot', status: 'incomplete', reason: `Test file is outside the Godot project: ${file}`, runs: [], counts: {}, duration_ms: 0};
    }
    suiteArgs.push('-a', suite);
  }
  const projectArgument = path.relative(root, projectDirectory) || '.';
  if (staged) {
    const importCommand = [...base, '--headless', '--path', projectArgument, '--import'];
    const imported = spawn(root, importCommand[0], importCommand.slice(1), {timeout, env, maxOutput: config.execution.max_output_bytes});
    if (imported.result.error || imported.timed_out) {
      return {
        adapter: 'godot',
        command: importCommand,
        status: 'incomplete',
        reason: imported.timed_out
          ? 'Godot project import timed out'
          : imported.result.error?.code === 'ENOENT'
            ? `godot command was not found (${base[0]}); install Godot 4 or set GODOT or execution.godot`
            : `Godot project import failed to start: ${imported.result.error?.message ?? 'unknown error'}`,
        runs: [{tests: tests.length, status: 'incomplete', duration_ms: imported.duration_ms, output: imported.output}],
        counts: {},
        duration_ms: imported.duration_ms
      };
    }
    if (imported.result.status !== 0) {
      return {
        adapter: 'godot',
        command: importCommand,
        status: 'incomplete',
        reason: `Godot project import failed (exit code ${imported.result.status})`,
        runs: [{tests: tests.length, status: 'incomplete', exit_code: imported.result.status, duration_ms: imported.duration_ms, output: imported.output}],
        counts: {},
        duration_ms: imported.duration_ms
      };
    }
  }
  const reportDirectory = fs.mkdtempSync(path.join(projectDirectory, '.nidarium-verify-gdunit-'));
  const reportRes = `res://${path.relative(projectDirectory, reportDirectory).split(path.sep).join('/')}`;
  const command = [...base, '--headless', '--path', projectArgument, '-s', 'res://addons/gdUnit4/bin/GdUnitCmdTool.gd', '--ignoreHeadlessMode', ...suiteArgs, '-rd', reportRes, '-c'];
  const execution = spawn(root, command[0], command.slice(1), {timeout, env, maxOutput: config.execution.max_output_bytes});
  let report = null;
  try {
    report = junitReport(reportDirectory);
  } finally {
    fs.rmSync(reportDirectory, {recursive: true, force: true});
  }
  if (execution.result.error || execution.timed_out) {
    return {
      adapter: 'godot',
      command,
      status: 'incomplete',
      reason: execution.timed_out
        ? 'Godot test run timed out'
        : execution.result.error?.code === 'ENOENT'
          ? `godot command was not found (${base[0]}); install Godot 4 or set GODOT or execution.godot`
          : `Godot test run failed to start: ${execution.result.error?.message ?? 'unknown error'}`,
      runs: [{tests: tests.length, status: 'incomplete', duration_ms: execution.duration_ms, output: execution.output}],
      counts: {},
      duration_ms: execution.duration_ms
    };
  }
  const exitCode = execution.result.status;
  if ([103, 104, 105].includes(exitCode)) {
    const reason = exitCode === 103
      ? 'GdUnit refused to run in headless mode'
      : exitCode === 104
        ? 'the Godot version is not supported by the installed GdUnit4'
        : 'a GdUnit test script failed to parse';
    return {
      adapter: 'godot',
      command,
      status: 'incomplete',
      reason,
      runs: [{tests: tests.length, status: 'incomplete', exit_code: exitCode, duration_ms: execution.duration_ms, output: execution.output}],
      counts: {},
      duration_ms: execution.duration_ms
    };
  }
  if (!report) {
    return {
      adapter: 'godot',
      command,
      status: 'incomplete',
      reason: `GdUnit requires exactly one readable JUnit report (exit code ${exitCode})`,
      runs: [{tests: tests.length, status: 'incomplete', exit_code: exitCode, duration_ms: execution.duration_ms, output: execution.output}],
      counts: {},
      duration_ms: execution.duration_ms
    };
  }
  const parsed = parseJUnit(report);
  const failed = parsed.counts.failed > 0 || (exitCode !== 0 && exitCode !== 101);
  const status = failed ? 'failed' : parsed.incomplete ? 'incomplete'
    : parsed.counts.tests === 0 ? 'no-tests-discovered' : 'passed';
  return {
    adapter: 'godot',
    command,
    status,
    failed_tests: parsed.failed,
    reason: failed ? 'selected GdUnit tests failed' : parsed.incomplete ? 'invalid or inconsistent JUnit report'
      : parsed.counts.tests === 0 ? 'the JUnit report has no test cases' : null,
    runs: [{
      tests: tests.length,
      status,
      exit_code: exitCode,
      counts: parsed.counts,
      duration_ms: execution.duration_ms,
      output: execution.output
    }],
    counts: parsed.counts,
    duration_ms: execution.duration_ms
  };
}

function commandRun({root, config, component, tests, timeout, env}) {
  const args = component.command.flatMap((token) => token === '{tests}' ? tests : [token]);
  const execution = spawn(root, args[0], args.slice(1), {timeout, env, maxOutput: config.execution.max_output_bytes});
  const {error, signal, status: exit, stdout, stderr} = execution.result;
  let reason;
  if (execution.timed_out) reason = 'Configured command timed out';
  else if (error?.code === 'ENOBUFS') reason = 'Configured command exceeded the output limit';
  else if (error) reason = 'Configured command failed to start: ' + error.message;
  else if (signal) reason = 'Configured command interrupted by ' + signal;
  else if (exit === null) reason = 'Configured command returned no exit status';
  if (reason) {
    return {
      adapter: 'command',
      status: 'incomplete',
      reason,
      runs: [{tests: tests.length, status: 'incomplete', duration_ms: execution.duration_ms, output: execution.output}],
      counts: {},
      duration_ms: execution.duration_ms
    };
  }
  // REQ-QA-008. Joining, redacting or clipping streams can create or erase a match.
  const pattern = new RegExp(component.success_pattern);
  const failed = exit !== 0;
  const matched = !failed && [stdout, stderr].some(stream => stream && pattern.test(stream));
  const status = failed ? 'failed' : matched ? 'passed' : 'incomplete';
  return {
    adapter: 'command',
    command: component.command,
    status,
    failed_tests: [],
    reason: failed ? 'Configured command exited nonzero' : matched ? null : 'Configured command exited zero without its success pattern',
    runs: [{
      tests: tests.length,
      status,
      exit_code: exit,
      duration_ms: execution.duration_ms,
      output: execution.output
    }],
    counts: {},
    duration_ms: execution.duration_ms
  };
}

const PYTEST_VERSION = /^pytest\s+(\S+)/;
const CARGO_VERSION = /^cargo\s+(\S+)/;
const COMMAND_VERSION = /(\d+(?:\.\d+)+(?:[-+][0-9A-Za-z.-]+)?)/;

// Probe a configured command executable. A component or static check can give
// an explicit version_command when the executable does not print its version
// with --version.
export function configuredCommandTool(command, {name = 'command', versionCommand = null} = {}) {
  const probe = Array.isArray(versionCommand) && versionCommand.length > 0
    ? versionCommand
    : Array.isArray(command) && command.length > 0 ? [command[0], '--version'] : null;
  const version = probe ? probeVersion(probe[0], probe.slice(1), COMMAND_VERSION).version : null;
  return {name, version, source: 'config'};
}

// Resolve one executable from configuration, an environment override or the
// host default, and probe its version when the command has no extra arguments.
function executableTool(name, {configured = null, fromEnv = null, versionArgs, pattern = null}) {
  const base = configured ?? (fromEnv ? [fromEnv] : [name]);
  const origin = configured ? 'config' : fromEnv ? 'environment' : 'host';
  if (base.length !== 1) return {name, version: null, source: origin};
  const probe = probeVersion(base[0], versionArgs, pattern);
  return {name, version: probe.version, source: origin === 'host' && !probe.started ? 'missing' : origin};
}

export function componentAdapterTool({root, toolRoot, config, component, env}) {
  const baseRoot = toolRoot ?? root;
  if (component.version_command) {
    return configuredCommandTool(component.command, {name: component.adapter, versionCommand: component.version_command});
  }
  switch (component.adapter) {
    case 'node':
      return {name: 'node', version: process.version, source: 'runtime'};
    case 'pytest': {
      if (component.command) return {name: 'pytest', version: null, source: 'config'};
      const interpreter = findPython({root: baseRoot, config, env});
      if (!interpreter) return {name: 'pytest', version: null, source: 'missing'};
      return {
        name: 'pytest',
        version: probeVersion(interpreter.command, [...interpreter.args, '-m', 'pytest', '--version'], PYTEST_VERSION).version,
        source: interpreter.source
      };
    }
    case 'vitest':
    case 'jest':
    case 'playwright': {
      const moduleName = component.adapter === 'playwright' ? '@playwright/test' : component.adapter;
      const tool = resolveNodeToolInfo(baseRoot, moduleName);
      return tool
        ? {name: component.adapter, version: tool.version, source: 'worktree'}
        : {name: component.adapter, version: null, source: 'missing'};
    }
    case 'dotnet':
      return executableTool('dotnet', {
        configured: config.execution.dotnet,
        fromEnv: env.NIDARIUM_VERIFY_DOTNET,
        versionArgs: ['--version']
      });
    case 'cargo': {
      if (config.execution.cargo) {
        return executableTool('cargo', {configured: config.execution.cargo, versionArgs: ['--version'], pattern: CARGO_VERSION});
      }
      const cargo = findCargo({env});
      return cargo
        ? {name: 'cargo', version: probeVersion(cargo, ['--version'], CARGO_VERSION).version, source: 'host'}
        : {name: 'cargo', version: null, source: 'missing'};
    }
    case 'godot':
      return executableTool('godot', {
        configured: config.execution.godot,
        fromEnv: env.GODOT,
        versionArgs: ['--version']
      });
    case 'command':
      return configuredCommandTool(component.command);
    default:
      return {name: component.adapter, version: null, source: 'missing'};
  }
}

export function runSelection({root, toolRoot = root, config, selection, env = process.env, timeout = null, staged = false}) {
  const started = performance.now();
  const results = [];
  const byComponent = new Map();
  for (const test of selection.tests) {
    if (!byComponent.has(test.component)) byComponent.set(test.component, []);
    byComponent.get(test.component).push(test.path);
  }
  for (const component of [...config.components].sort((left, right) => left.id.localeCompare(right.id, 'en'))) {
    const tests = byComponent.get(component.id);
    if (!tests || tests.length === 0) continue;
    const options = {
      root,
      toolRoot,
      config,
      component,
      tests: [...tests].sort((left, right) => left.localeCompare(right, 'en')),
      timeout: timeoutMs(config, component, timeout),
      env,
      staged
    };
    const tool = componentAdapterTool({root, toolRoot, config, component, env});
    const result = component.adapter === 'node'
      ? nodeRun(options)
      : component.adapter === 'pytest'
        ? pytestRun(options)
        : ['vitest', 'jest', 'playwright'].includes(component.adapter)
          ? jsonReportRun(options)
          : component.adapter === 'dotnet'
            ? dotnetRun(options)
            : component.adapter === 'cargo'
              ? cargoRun(options)
              : component.adapter === 'godot'
                ? godotRun(options)
                : commandRun(options);
    results.push({component: component.id, selected_tests: tests.length, ...result, tool});
  }
  const statuses = results.map((result) => result.status);
  let status;
  if (selection.tests.length === 0) status = selection.fallbacks.length > 0 ? 'no-tests-discovered' : 'no-tests-required';
  else if (statuses.includes('failed')) status = 'failed';
  else if (statuses.includes('incomplete')) status = 'incomplete';
  else if (statuses.includes('no-tests-discovered')) status = 'no-tests-discovered';
  else status = 'passed';
  return {
    status,
    selected_tests: selection.tests.length,
    executed_tests: results.reduce((sum, result) => sum + result.selected_tests, 0),
    components: results,
    duration_ms: Math.round(performance.now() - started)
  };
}

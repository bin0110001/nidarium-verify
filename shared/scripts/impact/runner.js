import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {summarizeNodeSuite} from '../node-tap-summary.js';
import {redactLog} from '../log-redaction.js';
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

function tapFailures(tap, root, testFiles) {
  const failures = [];
  let current = null;
  for (const line of tap.split('\n')) {
    const failed = /^[ \t]*not ok \d+ - (.+)$/.exec(line);
    if (failed) {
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

function jsonReportFailures(report, root) {
  const names = new Set();
  for (const fileResult of report.testResults ?? []) {
    const file = typeof fileResult.name === 'string'
      ? path.relative(root, fileResult.name).split(path.sep).join('/')
      : null;
    for (const assertion of fileResult.assertionResults ?? []) {
      if (assertion.status !== 'failed') continue;
      const title = assertion.fullName ?? assertion.title ?? 'unnamed test';
      names.add(file ? `${file} :: ${title}` : title);
    }
  }
  return [...names];
}

function playwrightFailures(report) {
  const names = new Set();
  const walk = (suite) => {
    const file = suite.file ?? null;
    for (const spec of suite.specs ?? []) {
      if (spec.ok !== false) continue;
      names.add(file ? `${file} :: ${spec.title}` : spec.title);
    }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report.suites ?? []) walk(suite);
  return [...names];
}

export function parsePytest(text) {
  const counts = {};
  for (const [name, pattern] of [
    ['passed', /(\d+) passed/],
    ['failed', /(\d+) failed/],
    ['errors', /(\d+) errors?/],
    ['skipped', /(\d+) skipped/],
    ['tests', /(\d+) (?:tests? )?collected/]
  ]) {
    const match = pattern.exec(text);
    if (match) counts[name] = Number(match[1]);
  }
  return {counts, found: Boolean(/(?:passed|failed|errors?|skipped|collected|no tests ran)/.test(text))};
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

function nodeRun({root, config, component, tests, timeout, env}) {
  const runs = [];
  const counts = {tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0};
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
    const summary = summarizeNodeSuite({status: execution.result.status, tap: execution.result.stdout ?? '', interruption: execution.timed_out ? 'timed out' : ''});
    for (const name of tapFailures(execution.result.stdout ?? '', root, chunk)) failedNames.add(name);
    for (const name of summary.cancelledTests ?? []) failedNames.add(name);
    for (const key of Object.keys(counts)) counts[key] += summary.counts[key] ?? 0;
    const summaryComplete = summary.counts.tests !== null;
    // Without a complete summary no test result is known. A crash or a signal
    // kill leaves the run incomplete, not failed, even when the exit is nonzero.
    const runFailed = summaryComplete && (execution.result.status !== 0 || summary.fail > 0 || summary.cancelled > 0);
    if (runFailed) failed = true;
    if (!summaryComplete) incomplete = true;
    runs.push({
      tests: chunk.length,
      status: runFailed ? 'failed' : summary.counts.tests === null ? 'incomplete' : 'passed',
      exit_code: execution.result.status,
      counts: summary.counts,
      detail: summary.detail,
      duration_ms: execution.duration_ms,
      output: execution.output
    });
  }
  return {
    adapter: 'node',
    command: [process.execPath, '--test', '...'],
    status: failed ? 'failed' : incomplete ? 'incomplete' : counts.tests === 0 ? 'no-tests-discovered' : 'passed',
    counts,
    failed_tests: [...failedNames],
    reason: failed ? 'selected Node tests failed' : incomplete ? reason ?? 'Node output had no complete TAP summary' : null,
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
  let failed = false;
  let incomplete = false;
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
      incomplete = true;
      reason = execution.timed_out ? 'pytest run timed out' : `pytest failed to start: ${execution.result.error?.message ?? 'unknown error'}`;
      runs.push({tests: chunk.length, status: 'incomplete', duration_ms: execution.duration_ms, output: execution.output});
      continue;
    }
    const parsed = parsePytest(`${execution.result.stdout ?? ''}${execution.result.stderr ?? ''}`);
    for (const name of pytestFailures(`${execution.result.stdout ?? ''}${execution.result.stderr ?? ''}`)) failedNames.add(name);
    for (const [key, value] of Object.entries(parsed.counts)) counts[key] = (counts[key] ?? 0) + value;
    const noTests = execution.result.status === 5 || /no tests ran/.test(execution.output);
    const runFailed = !noTests && execution.result.status !== 0;
    if (runFailed) failed = true;
    if (!parsed.found) incomplete = true;
    runs.push({
      tests: chunk.length,
      status: noTests ? 'no-tests-discovered' : runFailed ? 'failed' : !parsed.found ? 'incomplete' : 'passed',
      exit_code: execution.result.status,
      counts: parsed.counts,
      duration_ms: execution.duration_ms,
      output: execution.output
    });
  }
  return {
    adapter: 'pytest',
    command: base,
    status: failed ? 'failed' : incomplete ? 'incomplete' : runs.every((run) => run.status === 'no-tests-discovered') ? 'no-tests-discovered' : 'passed',
    counts,
    failed_tests: [...failedNames],
    reason: failed ? 'selected pytest tests failed' : incomplete ? reason ?? 'pytest output did not contain a result summary' : null,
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

function jsonReportRun({root, toolRoot, config, component, tests, timeout, env, name}) {
  const script = resolveNodeTool(toolRoot ?? root, name);
  if (!script) {
    return {adapter: name, status: 'incomplete', reason: `${name} is not installed in node_modules`, runs: [], counts: {}, duration_ms: 0};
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
    const args = name === 'vitest'
      ? [script, 'run', '--reporter=json', `--outputFile=${reportPath}`, ...chunk]
      : [script, '--json', `--outputFile=${reportPath}`, '--runTestsByPath', '--ci', ...chunk];
    const execution = spawn(root, process.execPath, args, {timeout, env, maxOutput: config.execution.max_output_bytes});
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
    const local = {
      tests: report.numTotalTests ?? 0,
      passed: report.numPassedTests ?? 0,
      failed: report.numFailedTests ?? 0,
      skipped: (report.numPendingTests ?? 0) + (report.numTodoTests ?? 0)
    };
    for (const name_ of jsonReportFailures(report, root)) failedNames.add(name_);
    for (const key of Object.keys(counts)) counts[key] += local[key];
    const runFailed = local.failed > 0 || report.success === false || execution.result.status !== 0;
    if (runFailed) failed = true;
    runs.push({
      tests: chunk.length,
      status: runFailed ? 'failed' : local.tests === 0 ? 'no-tests-discovered' : 'passed',
      exit_code: execution.result.status,
      counts: local,
      duration_ms: execution.duration_ms,
      output: execution.output
    });
  }
  return {
    adapter: name,
    command: [process.execPath, script, '...'],
    status: failed ? 'failed' : incomplete ? 'incomplete' : runs.every((run) => run.status === 'no-tests-discovered') ? 'no-tests-discovered' : 'passed',
    counts,
    failed_tests: [...failedNames],
    reason: failed ? `selected ${name} tests failed` : incomplete ? reason ?? `${name} output had no usable report` : null,
    runs,
    duration_ms: runs.reduce((sum, run) => sum + run.duration_ms, 0)
  };
}

function playwrightRun({root, toolRoot, config, component, tests, timeout, env}) {
  const script = resolveNodeTool(toolRoot ?? root, '@playwright/test');
  if (!script) {
    return {adapter: 'playwright', status: 'incomplete', reason: '@playwright/test is not installed in node_modules', runs: [], counts: {}, duration_ms: 0};
  }
  const runs = [];
  const counts = {tests: 0, passed: 0, failed: 0, skipped: 0};
  const failedNames = new Set();
  let failed = false;
  let incomplete = false;
  let reason = null;
  for (const chunk of chunks(tests, CHUNK_SIZE)) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nidarium-verify-playwright-'));
    const reportPath = path.join(directory, 'report.json');
    const modules = path.join(toolRoot ?? root, 'node_modules');
    const nodePath = [modules, env.NODE_PATH].filter(Boolean).join(path.delimiter);
    const execution = spawn(root, process.execPath, [script, 'test', '--reporter=json', ...chunk], {
      timeout,
      env: {...env, PLAYWRIGHT_JSON_OUTPUT_NAME: reportPath, NODE_PATH: nodePath},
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
      reason = execution.timed_out ? 'playwright run timed out' : `playwright failed to start: ${execution.result.error?.message ?? 'unknown error'}`;
      runs.push({tests: chunk.length, status: 'incomplete', duration_ms: execution.duration_ms, output: execution.output});
      continue;
    }
    if (!report) {
      incomplete = true;
      reason = reason ?? 'playwright produced no JSON report';
      runs.push({tests: chunk.length, status: 'incomplete', exit_code: execution.result.status, duration_ms: execution.duration_ms, output: execution.output});
      continue;
    }
    const stats = report.stats ?? {};
    const expected = Number(stats.expected ?? 0);
    const flaky = Number(stats.flaky ?? 0);
    const local = {
      tests: expected + flaky + Number(stats.unexpected ?? 0) + Number(stats.skipped ?? 0),
      passed: expected + flaky,
      failed: Number(stats.unexpected ?? 0),
      skipped: Number(stats.skipped ?? 0)
    };
    for (const name_ of playwrightFailures(report)) failedNames.add(name_);
    for (const key of Object.keys(counts)) counts[key] += local[key];
    const runFailed = local.failed > 0 || execution.result.status !== 0;
    if (runFailed) failed = true;
    runs.push({
      tests: chunk.length,
      status: runFailed ? 'failed' : local.tests === 0 ? 'no-tests-discovered' : 'passed',
      exit_code: execution.result.status,
      counts: local,
      duration_ms: execution.duration_ms,
      output: execution.output
    });
  }
  return {
    adapter: 'playwright',
    command: [process.execPath, script, 'test', '--reporter=json', '...'],
    status: failed ? 'failed' : incomplete ? 'incomplete' : runs.every((run) => run.status === 'no-tests-discovered') ? 'no-tests-discovered' : 'passed',
    counts,
    failed_tests: [...failedNames],
    reason: failed ? 'selected playwright tests failed' : incomplete ? reason ?? 'playwright output had no usable report' : null,
    runs,
    duration_ms: runs.reduce((sum, run) => sum + run.duration_ms, 0)
  };
}

export function parseTrxReport(text) {
  const counts = {tests: 0, passed: 0, failed: 0, skipped: 0};
  const failed = [];
  const pattern = /<UnitTestResult\b([^>]*)>/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    counts.tests += 1;
    const outcome = /\boutcome="([^"]+)"/.exec(match[1])?.[1] ?? '';
    const name = /\btestName="([^"]+)"/.exec(match[1])?.[1];
    if (outcome === 'Passed') counts.passed += 1;
    else if (outcome === 'NotExecuted' || outcome === 'Inconclusive') counts.skipped += 1;
    else {
      counts.failed += 1;
      if (name) failed.push(name);
    }
  }
  return {counts, failed};
}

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
  const parsed = parseTrxReport(trx);
  const counts = parsed.counts;
  const failed = counts.failed > 0 || execution.result.status !== 0;
  return {
    adapter: 'dotnet',
    command,
    status: failed ? 'failed' : counts.tests === 0 ? 'no-tests-discovered' : 'passed',
    failed_tests: parsed.failed,
    reason: failed ? 'selected .NET tests failed' : counts.tests === 0 ? 'the TRX report has no test results' : null,
    runs: [{
      tests: tests.length,
      status: failed ? 'failed' : counts.tests === 0 ? 'no-tests-discovered' : 'passed',
      exit_code: execution.result.status,
      counts,
      duration_ms: execution.duration_ms,
      output: execution.output
    }],
    counts,
    duration_ms: execution.duration_ms
  };
}

export function parseCargo(text) {
  const counts = {tests: 0, passed: 0, failed: 0, skipped: 0};
  const failed = [];
  let summaries = 0;
  for (const match of text.matchAll(/test result: (?:ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored; (\d+) measured; (\d+) filtered out/g)) {
    summaries += 1;
    counts.passed += Number(match[1]);
    counts.failed += Number(match[2]);
    counts.skipped += Number(match[3]);
  }
  for (const match of text.matchAll(/^test (\S+) \.\.\. FAILED\r?$/gm)) failed.push(match[1]);
  counts.tests = counts.passed + counts.failed + counts.skipped;
  return {counts, summaries, failed};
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
  const parsed = parseCargo(execution.output);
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
  const failed = parsed.counts.failed > 0 || execution.result.status !== 0;
  return {
    adapter: 'cargo',
    command,
    status: failed ? 'failed' : parsed.counts.tests === 0 ? 'no-tests-discovered' : 'passed',
    failed_tests: parsed.failed,
    reason: failed ? 'selected cargo tests failed' : parsed.counts.tests === 0 ? 'cargo reported no tests' : null,
    runs: [{
      tests: tests.length,
      status: failed ? 'failed' : parsed.counts.tests === 0 ? 'no-tests-discovered' : 'passed',
      exit_code: execution.result.status,
      counts: parsed.counts,
      duration_ms: execution.duration_ms,
      output: execution.output
    }],
    counts: parsed.counts,
    duration_ms: execution.duration_ms
  };
}

export function parseJUnit(text) {
  const counts = {tests: 0, passed: 0, failed: 0, skipped: 0};
  const failed = [];
  let found = false;
  const attribute = (tag, name) => {
    const match = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
    return match ? Number(match[1]) : 0;
  };
  for (const tag of text.match(/<testsuite\b[^>]*>/g) ?? []) {
    found = true;
    counts.tests += attribute(tag, 'tests');
    counts.failed += attribute(tag, 'failures') + attribute(tag, 'errors');
    counts.skipped += attribute(tag, 'skipped');
  }
  if (!found && (/<testsuites\b/.test(text) || /<testcase\b/.test(text))) {
    found = true;
    counts.tests = (text.match(/<testcase\b/g) ?? []).length;
    counts.failed = (text.match(/<failure\b/g) ?? []).length + (text.match(/<error\b/g) ?? []).length;
    counts.skipped = (text.match(/<skipped\b/g) ?? []).length;
  }
  for (const match of text.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const body = match[2] ?? '';
    if (!/<(?:failure|error)\b/.test(body)) continue;
    const name = /\bname="([^"]*)"/.exec(match[1])?.[1];
    const className = /\bclassname="([^"]*)"/.exec(match[1])?.[1];
    if (name) failed.push(className ? `${className}::${name}` : name);
  }
  counts.passed = Math.max(0, counts.tests - counts.failed - counts.skipped);
  return {counts, found, failed};
}

function junitReport(directory) {
  let entries;
  try {
    entries = fs.readdirSync(directory, {recursive: true});
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (path.basename(entry) !== 'results.xml') continue;
    try {
      return fs.readFileSync(path.join(directory, entry), 'utf8');
    } catch {
      return null;
    }
  }
  return null;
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
      reason: `GdUnit produced no JUnit report (exit code ${exitCode})`,
      runs: [{tests: tests.length, status: 'incomplete', exit_code: exitCode, duration_ms: execution.duration_ms, output: execution.output}],
      counts: {},
      duration_ms: execution.duration_ms
    };
  }
  const parsed = parseJUnit(report);
  const failed = parsed.counts.failed > 0 || (exitCode !== 0 && exitCode !== 101);
  return {
    adapter: 'godot',
    command,
    status: failed ? 'failed' : parsed.counts.tests === 0 ? 'no-tests-discovered' : 'passed',
    failed_tests: parsed.failed,
    reason: failed ? 'selected GdUnit tests failed' : parsed.counts.tests === 0 ? 'the JUnit report has no test cases' : null,
    runs: [{
      tests: tests.length,
      status: failed ? 'failed' : parsed.counts.tests === 0 ? 'no-tests-discovered' : 'passed',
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
  if (execution.result.error || execution.timed_out) {
    return {
      adapter: 'command',
      status: 'incomplete',
      reason: execution.timed_out ? 'Configured command timed out' : `Configured command failed to start: ${execution.result.error?.message ?? 'unknown error'}`,
      runs: [{tests: tests.length, status: 'incomplete', duration_ms: execution.duration_ms, output: execution.output}],
      counts: {},
      duration_ms: execution.duration_ms
    };
  }
  const matched = new RegExp(component.success_pattern).test(execution.output);
  const failed = execution.result.status !== 0;
  return {
    adapter: 'command',
    command: component.command,
    status: failed ? 'failed' : matched ? 'passed' : 'incomplete',
    failed_tests: [],
    reason: failed ? 'Configured command exited nonzero' : matched ? null : 'Configured command exited zero without its success pattern',
    runs: [{
      tests: tests.length,
      status: failed ? 'failed' : matched ? 'passed' : 'incomplete',
      exit_code: execution.result.status,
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
        : component.adapter === 'vitest' || component.adapter === 'jest'
          ? jsonReportRun({...options, name: component.adapter})
          : component.adapter === 'playwright'
            ? playwrightRun(options)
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

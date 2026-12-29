import fs from 'node:fs';
import path from 'node:path';
import {DEFAULT_CONFIG_NAMES, loadConfig} from './config.js';
import {ConfigError, UsageError} from './errors.js';
import {EXIT, exitCodeForStatus, loadStagedConfig, planVerification, runVerification} from './engine.js';
import {EVIDENCE_SCHEMA, verifyEvidenceFile} from './evidence.js';
import {assertRepositoryRoot} from './git.js';
import {discoverProject} from './discovery.js';
import {buildGraph} from './graph.js';
import {formatInit, initProject} from './init.js';
import {diagnose, formatDoctor} from './doctor.js';
import {formatExplain, formatPlan, formatRun} from './report.js';
import {
  addRegressionCase,
  confirmRegressionCase,
  loadRegressionCases,
  regressionCasesPath,
  removeRegressionCase,
  reviewDates,
  reviewDue,
  REVIEW_DAYS
} from './regression.js';
import {loadCoverageMap, parseLcov, recordCoverage, removeCoverage, coverageMapPath} from './coverage.js';
import {importGraphify, loadGraphifyEdges, removeGraphify} from './graphify.js';
import {readHistory} from './history.js';
import {PROVIDER_SCHEMA, listProviders} from './providers.js';
import {planNodeSyntax, runNodeSyntax} from './node-syntax.js';
import {planConfiguredStatic, runConfiguredStatic} from './static-checks.js';
import {assertToolVersions} from './toolchain.js';
import {compareStaticBaseline, loadStaticBaseline} from './baseline.js';
import {resolveScope} from './scopes.js';
import {withStagedSnapshot} from './staged-snapshot.js';
import {hookStatus, installHook, removeHook} from './hook.js';
import {explainFile} from './selector.js';
import {isSafeRelative, normalizeRelative, sha256Text} from './util.js';

export const VERSION = '0.75.0';

const HELP = `nidarium-verify ${VERSION}

Usage:
  nidarium-verify init [options]
  nidarium-verify doctor [options]
  nidarium-verify plan [scope] [options]
  nidarium-verify run [scope] [options]
  nidarium-verify pre-commit [options]
  nidarium-verify hook install|remove|status [options]
  nidarium-verify explain --file FILE [options]
  nidarium-verify regression add|list|remove|confirm [options]
  nidarium-verify coverage import|list|remove [options]
  nidarium-verify graphify import|show|remove [options]
  nidarium-verify history [options]
  nidarium-verify syntax [scope] [options]
  nidarium-verify syntax [scope] --baseline FILE [options]
  nidarium-verify static [scope] [options]
  nidarium-verify static [scope] --baseline FILE [options]
  nidarium-verify providers [options]
  nidarium-verify verify-evidence --evidence FILE [options]

Comparison scope (choose one; default --working-tree):
  --working-tree           staged, unstaged and untracked changes against HEAD
  --base REF               delivery changes from merge-base(REF, HEAD) plus working tree
  --incremental            changes since the last successful verification snapshot
  --staged                 staged changes in the Git index against HEAD (plan, syntax, run and static)

Selection and execution:
  --mode affected|smoke|full   selection mode (default from configuration)
  --timeout SECONDS            execution timeout override
  --root DIR                   repository root (default: current directory)
  --config FILE                versioned configuration file
  --report FILE                evidence output path (default: .nidarium-verify/evidence.json;
                               .nidarium-verify/evidence-staged.json for staged runs)
  --no-report                  do not write evidence
  --format human|json          output format
  --plan                       list static files or checks without running commands (syntax, static)
  --baseline FILE              compare syntax or static findings with a saved result (syntax, static)

Setup:
  --force                      replace an existing configuration (init only)

Regression cases:
  --test FILE                  a discovered test path (add: inferred from failed names when one matches)
  --evidence FILE              failed full-suite evidence (default: .nidarium-verify/evidence.json)
  --reason TEXT                why the case is recorded
  --days N                     review interval for add or confirm (default: 90)

Coverage map (adds tests to a selection; never removes one):
  --test FILE                  the test the coverage belongs to
  --lcov FILE                  LCOV output from running that test alone (import)

Graphify recommendations (add tests; never replace a required check):
  --graph FILE                 edge list or node-link graph JSON (import)

History:
  --limit N                    show the last N runs (default: 20)

Static syntax:
  syntax checks changed .js, .mjs and .cjs files with node --check; it needs no
  configuration and reports findings directly.

Staged execution:
  plan --staged and run --staged read configuration, tests and the dependency
  graph from a disposable copy of the staged index, so unstaged edits cannot
  change selection. They ignore worktree local selection state (regression
  cases, coverage map and Graphify edges). run --staged executes selected Node,
  pytest, command, Vitest, Jest, Playwright, .NET, Cargo and Godot adapter tests
  there. Command
  executables, the .NET SDK, Cargo and Godot come from PATH or the host, and
  Vitest, Jest and Playwright come from worktree node_modules.
  pre-commit is the direct staged check: it runs the same staged check for
  Node, pytest, command, Vitest, Jest, Playwright, .NET, Cargo and Godot and
  is developer feedback, not a merge gate. Staged runs and pre-commit write
  .nidarium-verify/evidence-staged.json by default, so they do not replace
  evidence in .nidarium-verify/evidence.json.

Git pre-commit hook (optional developer feedback, not a merge gate):
  hook install writes a pre-commit hook in the Git hooks folder that runs
  nidarium-verify pre-commit. hook remove removes only a hook installed by
  this tool. hook status reports the state. Bypass with: git commit --no-verify

Static checks:
  static runs configured static_checks commands on matching changed files;
  findings use the configured check id as rule. static --staged reads the
  configuration and changed files from a disposable snapshot of the staged
  index, so unstaged edits cannot change findings.

Evidence:
  --require-delivery           reject non-delivery evidence (working-tree, staged or incremental)
  --strict-tools               reject evidence when resolved tools or toolchain Python differ from the recorded tools

Exit codes:
  0 success or no tests required   1 internal error
  2 no tests discovered            3 selected tests failed
  4 invalid configuration/usage    5 incomplete execution
  6 stale evidence or workspace, or a run lock is held
`;

const VALUE_OPTIONS = new Set(['root', 'config', 'base', 'mode', 'format', 'report', 'timeout', 'file', 'evidence', 'test', 'reason', 'days', 'lcov', 'limit', 'graph', 'baseline']);
const FLAG_OPTIONS = new Set(['working-tree', 'staged', 'incremental', 'no-report', 'require-delivery', 'strict-tools', 'force', 'help', 'version', 'plan']);
const COMMANDS = ['init', 'doctor', 'plan', 'run', 'pre-commit', 'hook', 'syntax', 'static', 'explain', 'regression', 'coverage', 'graphify', 'history', 'providers', 'verify-evidence', 'help', 'version'];

function camel(name) {
  return name.replace(/-([a-z])/g, (_, character) => character.toUpperCase());
}

export function parseArgs(argv) {
  let command = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'help';
  let index = argv[0] && !argv[0].startsWith('-') ? 1 : 0;
  let action = null;
  const options = {format: 'human'};
  while (index < argv.length) {
    const token = argv[index++];
    if (!token.startsWith('--')) {
      if ((command === 'regression' || command === 'coverage' || command === 'graphify' || command === 'hook') && !action) {
        action = token;
        continue;
      }
      throw new UsageError(`Unexpected argument "${token}"`);
    }
    let name = token.slice(2);
    let value = null;
    const equals = name.indexOf('=');
    if (equals >= 0) {
      value = name.slice(equals + 1);
      name = name.slice(0, equals);
    }
    if (name === 'help' || name === 'version') {
      command = name;
      continue;
    }
    if (!VALUE_OPTIONS.has(name) && !FLAG_OPTIONS.has(name)) throw new UsageError(`Unknown option "--${name}"`);
    if (FLAG_OPTIONS.has(name)) {
      if (value !== null) throw new UsageError(`--${name} does not take a value`);
      options[camel(name)] = true;
      continue;
    }
    if (value === null) {
      if (index >= argv.length || argv[index].startsWith('--')) throw new UsageError(`--${name} needs a value`);
      value = argv[index++];
    }
    options[camel(name)] = value;
  }
  if (!COMMANDS.includes(command)) throw new UsageError(`Unknown command "${command}"`);
  if (options.mode && !['affected', 'smoke', 'full'].includes(options.mode)) throw new UsageError('--mode must be affected, smoke or full');
  if (!['human', 'json'].includes(options.format)) throw new UsageError('--format must be human or json');
  if (options.timeout !== undefined) {
    const seconds = Number(options.timeout);
    if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new UsageError('--timeout must be a positive integer number of seconds');
    options.timeout = seconds;
  }
  if (options.days !== undefined) {
    const days = Number(options.days);
    if (!Number.isSafeInteger(days) || days <= 0) throw new UsageError('--days must be a positive integer number of days');
    options.days = days;
  }
  if (options.limit !== undefined) {
    const limit = Number(options.limit);
    if (!Number.isSafeInteger(limit) || limit <= 0) throw new UsageError('--limit must be a positive integer');
    options.limit = limit;
  }
  if (command === 'coverage' && action && !['import', 'list', 'remove'].includes(action)) {
    throw new UsageError('coverage needs import, list or remove');
  }
  if (command === 'graphify' && action && !['import', 'show', 'remove'].includes(action)) {
    throw new UsageError('graphify needs import, show or remove');
  }
  if (options.workingTree && (options.base || options.incremental || options.staged)) throw new UsageError('--working-tree cannot be combined with another scope');
  if (options.staged && (options.base || options.incremental)) throw new UsageError('--staged cannot be combined with another scope');
  if (command === 'pre-commit' && (options.workingTree || options.staged || options.base || options.incremental)) {
    throw new UsageError('pre-commit always checks staged content; do not combine it with --working-tree, --staged, --base or --incremental');
  }
  if (command === 'hook' && (options.workingTree || options.staged || options.base || options.incremental)) {
    throw new UsageError('hook manages the Git hook only; do not combine it with --working-tree, --staged, --base or --incremental');
  }
  if (options.staged && !['plan', 'syntax', 'run', 'static'].includes(command)) throw new UsageError('--staged is only supported for plan, syntax, run and static');
  if (options.strictTools && command !== 'verify-evidence') throw new UsageError('--strict-tools is only valid for verify-evidence');
  if (options.force && command !== 'init') throw new UsageError('--force is only valid for init');
  if (options.plan && !['syntax', 'static'].includes(command)) throw new UsageError('--plan is only valid for syntax and static');
  if (options.baseline && !['syntax', 'static'].includes(command)) throw new UsageError('--baseline is only valid for syntax and static');
  if (options.baseline && options.plan) throw new UsageError('--baseline cannot be combined with --plan');
  if (command === 'regression' && action && !['add', 'list', 'remove', 'confirm'].includes(action)) {
    throw new UsageError('regression needs add, list, remove or confirm');
  }
  if (command === 'hook' && !['install', 'remove', 'status'].includes(action)) {
    throw new UsageError('hook needs install, remove or status');
  }
  return {command, options, action};
}

function formatHook(result) {
  const note = 'The hook is developer feedback, not a merge gate; bypass with: git commit --no-verify.\n';
  if (result.action === 'installed') return `Installed pre-commit hook at ${result.path}.\n${note}`;
  if (result.action === 'removed') {
    return result.removed ? `Removed pre-commit hook at ${result.path}.\n` : 'No pre-commit hook is installed.\n';
  }
  const state = result.state === 'installed'
    ? `installed at ${result.path}`
    : result.state === 'foreign'
      ? `another hook exists at ${result.path} (not installed by nidarium-verify)`
      : `not installed (${result.path})`;
  return `Pre-commit hook: ${state}.\n${note}`;
}

function formatRegression(result) {
  if (result.action === 'list') {
    if (result.cases.length === 0) return 'No regression cases recorded.\n';
    return `${result.cases.map((entry) => `${entry.test}  ${entry.component ?? 'unknown'}${entry.missing ? '  (missing test)' : ''}  review ${entry.review_after ?? 'none'}${entry.review_due ? ' (due)' : ''}  ${entry.reason ?? ''}`.trimEnd()).join('\n')}\n`;
  }
  if (result.action === 'removed') return `Removed regression case ${result.test}.\n`;
  if (result.action === 'confirmed') return `Confirmed regression case ${result.case.test} until ${result.case.review_after}.\n`;
  return `Recorded regression case ${result.case.test} (${result.case.component}), review after ${result.case.review_after}.\n`;
}

function regressionCommand(root, options, action) {
  if (!['add', 'list', 'remove', 'confirm'].includes(action)) throw new UsageError('regression needs add, list, remove or confirm');
  const config = loadConfig(root, options.config);
  assertRepositoryRoot(root);
  const discovery = discoverProject(root, config);
  const relativePath = normalizeRelative(path.relative(root, regressionCasesPath(root)));
  if (action === 'list') {
    return {
      schema: 'nidarium-verify-regression/v1',
      command: 'regression',
      action: 'list',
      path: relativePath,
      cases: loadRegressionCases(root).cases.map((entry) => ({
        ...entry,
        missing: !discovery.testById.has(entry.test),
        review_due: reviewDue(entry)
      }))
    };
  }
  if (options.test) {
    options.test = normalizeRelative(options.test);
    if (!isSafeRelative(options.test)) throw new UsageError('--test must be repository-relative');
  }
  if (action === 'remove' || action === 'confirm') {
    if (!options.test) throw new UsageError(`regression ${action} needs --test`);
    if (action === 'confirm') {
      const confirmed = confirmRegressionCase(root, options.test, {days: options.days ?? REVIEW_DAYS});
      if (!confirmed) throw new ConfigError(`No regression case is recorded for ${options.test}`);
      return {schema: 'nidarium-verify-regression/v1', command: 'regression', action: 'confirmed', path: relativePath, case: confirmed};
    }
    if (!removeRegressionCase(root, options.test)) throw new ConfigError(`No regression case is recorded for ${options.test}`);
    return {schema: 'nidarium-verify-regression/v1', command: 'regression', action: 'removed', path: relativePath, test: options.test};
  }
  if (options.test && !discovery.testById.has(options.test)) {
    throw new ConfigError(`${options.test} is not a discovered test; add it to the configuration first`);
  }
  const evidenceFile = options.evidence ? path.resolve(root, options.evidence) : path.join(root, '.nidarium-verify', 'evidence.json');
  if (!fs.existsSync(evidenceFile)) throw new ConfigError(`Evidence file was not found: ${evidenceFile}`);
  let evidence;
  try {
    evidence = JSON.parse(fs.readFileSync(evidenceFile, 'utf8'));
  } catch (error) {
    throw new ConfigError(`Evidence file is not valid JSON: ${error.message}`);
  }
  if (evidence.schema !== EVIDENCE_SCHEMA) throw new ConfigError(`Evidence has an unexpected schema: ${evidence.schema ?? 'missing'}`);
  if (evidence.verification_status !== 'failed') throw new ConfigError(`Evidence status is ${evidence.verification_status ?? 'unknown'}, not failed`);
  if (evidence.selection?.full_suite !== true) throw new ConfigError('Evidence is not from a full-suite run');

  // A failed name that names or prefixes a discovered test file identifies that
  // file. Names without a file (method names) cannot be inferred safely.
  const failedFiles = new Map();
  for (const componentResult of evidence.execution?.components ?? []) {
    for (const name of componentResult.failed_tests ?? []) {
      for (const test of discovery.testById.keys()) {
        if (failedFiles.has(test)) continue;
        if (name === test || name.startsWith(`${test}::`) || name.startsWith(`${test} :: `) || name.startsWith(`${test} > `)) {
          failedFiles.set(test, name);
        }
      }
    }
  }
  if (!options.test) {
    const inferred = [...failedFiles.keys()].sort((left, right) => left.localeCompare(right, 'en'));
    if (inferred.length === 1) options.test = inferred[0];
    else if (inferred.length === 0) throw new ConfigError('regression add needs --test; the evidence reports no failed test file');
    else throw new ConfigError(`regression add needs --test; the evidence reports failed files: ${inferred.join(', ')}`);
  }
  const test = options.test;
  const component = discovery.testById.get(test);
  if (!evidence.selection.selected?.some((entry) => entry.path === test)) throw new ConfigError(`Evidence did not include ${test}`);
  const failedNames = evidence.execution?.components
    ?.find((entry) => entry.component === component)
    ?.failed_tests ?? [];
  const relativeEvidence = normalizeRelative(path.relative(root, evidenceFile));
  if (!isSafeRelative(relativeEvidence)) throw new ConfigError('Evidence file must be inside the repository');
  const entry = {
    test,
    component,
    reason: options.reason ?? 'full-suite failure missed by affected selection',
    recorded_at: new Date().toISOString(),
    ...reviewDates(new Date(), options.days ?? REVIEW_DAYS),
    evidence: {
      path: relativeEvidence,
      sha256: sha256Text(fs.readFileSync(evidenceFile, 'utf8')),
      head: evidence.workspace?.head ?? null,
      scope: evidence.scope?.kind ?? null,
      failed_tests: failedNames
    }
  };
  addRegressionCase(root, entry);
  return {schema: 'nidarium-verify-regression/v1', command: 'regression', action: 'added', path: relativePath, case: entry};
}

function formatCoverage(result) {
  if (result.action === 'list') {
    if (result.tests.length === 0) return 'No coverage map recorded.\n';
    return `${result.tests.map((entry) => `${entry.test}  ${entry.files} file(s)${entry.missing ? '  (missing test)' : ''}`).join('\n')}\n`;
  }
  if (result.action === 'removed') return `Removed coverage for ${result.test}.\n`;
  return `Recorded ${result.files.length} file(s) for ${result.test}.\n`;
}

function coverageCommand(root, options, action) {
  if (!['import', 'list', 'remove'].includes(action)) throw new UsageError('coverage needs import, list or remove');
  const config = loadConfig(root, options.config);
  assertRepositoryRoot(root);
  const discovery = discoverProject(root, config);
  const relativePath = normalizeRelative(path.relative(root, coverageMapPath(root)));
  const schema = 'nidarium-verify-coverage/v1';
  if (action === 'list') {
    const map = loadCoverageMap(root);
    return {
      schema,
      command: 'coverage',
      action: 'list',
      path: relativePath,
      sha256: map?.sha256 ?? null,
      tests: map
        ? [...map.tests].map(([test, files]) => ({test, files: files.size, missing: !discovery.testById.has(test)}))
          .sort((left, right) => left.test.localeCompare(right.test, 'en'))
        : []
    };
  }
  if (!options.test) throw new UsageError(`coverage ${action} needs --test`);
  const test = normalizeRelative(options.test);
  if (!isSafeRelative(test)) throw new UsageError('--test must be repository-relative');
  if (action === 'remove') {
    if (!removeCoverage(root, test)) throw new ConfigError(`No coverage is recorded for ${test}`);
    return {schema, command: 'coverage', action: 'removed', path: relativePath, test};
  }
  if (!discovery.testById.has(test)) throw new ConfigError(`${test} is not a discovered test; add it to the configuration first`);
  if (!options.lcov) throw new UsageError('coverage import needs --lcov');
  const lcovFile = path.resolve(root, options.lcov);
  if (!fs.existsSync(lcovFile)) throw new ConfigError(`LCOV file was not found: ${lcovFile}`);
  const files = parseLcov(fs.readFileSync(lcovFile, 'utf8'), root).filter((file) => file !== test);
  if (files.length === 0) throw new ConfigError('The LCOV file lists no executed repository file');
  const recorded = recordCoverage(root, test, files);
  return {schema, command: 'coverage', action: 'imported', path: recorded.path, test, files: recorded.files};
}

function graphifyCommand(root, options, action) {
  if (!['import', 'show', 'remove'].includes(action)) throw new UsageError('graphify needs import, show or remove');
  const schema = 'nidarium-verify-graphify/v1';
  if (action === 'import') {
    if (!options.graph) throw new UsageError('graphify import needs --graph');
    return {schema, command: 'graphify', action: 'imported', ...importGraphify(root, path.resolve(root, options.graph))};
  }
  if (action === 'remove') {
    if (!removeGraphify(root)) throw new ConfigError('No Graphify edges are recorded');
    return {schema, command: 'graphify', action: 'removed'};
  }
  const graph = loadGraphifyEdges(root);
  return {schema, command: 'graphify', action: 'show', path: graph?.path ?? null, edges: graph?.edges ?? 0, sha256: graph?.sha256 ?? null};
}

function formatGraphify(result) {
  if (result.action === 'removed') return 'Removed the Graphify edges.\n';
  if (result.action === 'imported') return `Imported ${result.edges} edge(s) into ${result.path}.\n`;
  return result.path ? `${result.edges} edge(s) in ${result.path}\n` : 'No Graphify edges recorded.\n';
}

function formatStatic(result) {
  const lines = [
    `nidarium-verify ${result.command} (${result.provider.id})`,
    `Status: ${result.status}${result.reason ? ` — ${result.reason}` : ''}`,
    `Checked: ${result.checked.length} file(s)`
  ];
  if (result.unsupported.length > 0) lines.push(`Unsupported: ${result.unsupported.join(', ')}`);
  if (result.findings.length > 0) {
    lines.push('Findings:');
    for (const finding of result.findings) {
      const start = finding.range?.start;
      const location = start?.line ? `:${start.line}${start.column ? `:${start.column}` : ''}` : '';
      lines.push(`  ${finding.severity} ${finding.rule} ${finding.path}${location} ${finding.message}`);
    }
  }
  if (result.incomplete.length > 0) {
    lines.push('Incomplete:');
    for (const entry of result.incomplete) lines.push(`  ${entry.outcome} ${entry.path}: ${entry.detail}`);
  }
  if (result.baseline) {
    lines.push(`Baseline: ${result.baseline.status} (${result.baseline.path})${result.baseline.reason ? ` — ${result.baseline.reason}` : ''}`);
    if (result.baseline.classifications.length > 0) {
      lines.push('Baseline classifications:');
      for (const entry of result.baseline.classifications) {
        const finding = entry.finding;
        const start = finding.range?.start;
        const location = start?.line ? `:${start.line}${start.column ? `:${start.column}` : ''}` : '';
        lines.push(`  ${entry.classification} ${finding.rule} ${finding.path}${location} ${finding.message}${entry.reason ? ` (${entry.reason})` : ''}`);
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

function formatStaticPlan(result) {
  const lines = [
    `nidarium-verify ${result.command} plan (${result.provider.id})`,
    `Status: ${result.status}${result.reason ? ` — ${result.reason}` : ''}`
  ];
  if (result.command === 'syntax') {
    if (result.files.length > 0) lines.push(`Files: ${result.files.join(', ')}`);
    if (result.missing.length > 0) lines.push(`Missing: ${result.missing.join(', ')}`);
  } else if (result.checks.length > 0) {
    lines.push('Checks:');
    for (const check of result.checks) {
      const targets = [...check.files, ...check.missing.map((file) => `${file} (missing)`)];
      lines.push(`  ${check.id} (${check.category}): ${targets.join(', ') || 'none'}`);
    }
  }
  if (result.unsupported.length > 0) lines.push(`Unsupported: ${result.unsupported.join(', ')}`);
  if (result.scope_expansions?.length > 0) {
    lines.push('Scope expansions:');
    for (const entry of result.scope_expansions) lines.push(`  ${entry.check}: ${entry.reason}`);
  }
  return `${lines.join('\n')}\n`;
}

function attachBaseline({root, result, baselineOption, changes, configSha256 = null}) {
  const baselineFile = path.resolve(root, baselineOption);
  const loaded = loadStaticBaseline(baselineFile);
  const relativeBaseline = normalizeRelative(path.relative(root, baselineFile));
  return {
    ...result,
    baseline: compareStaticBaseline({
      result,
      baseline: loaded.baseline,
      baselinePath: isSafeRelative(relativeBaseline) ? relativeBaseline : baselineFile,
      baselineProblem: loaded.status === 'loaded' ? null : {status: loaded.status, reason: loaded.reason},
      baselineSha256: loaded.sha256,
      changes,
      configSha256
    })
  };
}

function formatProviders(result) {
  const lines = [`nidarium-verify providers (${result.providers.length})`];
  for (const provider of result.providers) {
    const languages = provider.languages.length > 0 ? provider.languages.join(', ') : 'any language';
    const prerequisites = [...provider.tool_commands, ...provider.tool_modules, ...provider.file_prerequisites];
    lines.push(`  ${provider.id} (${provider.category}): ${languages}; requires ${prerequisites.join(', ') || 'configured command'}; parser ${provider.result_parser}; staged ${provider.staged.supported ? 'supported' : 'not supported'}`);
  }
  return `${lines.join('\n')}\n`;
}

function formatHistory(result) {
  if (result.records.length === 0) return `No runs recorded in ${result.path}.\n`;
  const lines = result.records.map((record) => {
    const timing = record.selection_ms === undefined ? '-' : `${record.selection_ms} ms`;
    return `${record.recorded_at}  ${record.status}  ${record.mode ?? '-'}  ${record.scope.kind}${record.scope.delivery ? ' (delivery)' : ''}  ${record.selected_count}/${record.total_count} tests  ${timing}  ${String(record.head ?? '').slice(0, 12)}`;
  });
  const footer = result.skipped > 0 ? `\n${result.skipped} unreadable line(s) skipped` : '';
  return `${lines.join('\n')}${footer}\n`;
}

function print(value, format) {
  process.stdout.write(format === 'json' ? `${JSON.stringify(value, null, 2)}\n` : value);
}

function printError(error, format) {
  if (format === 'json') process.stdout.write(`${JSON.stringify({error: error.message, exit_code: error.exitCode ?? 1}, null, 2)}\n`);
  else process.stderr.write(`nidarium-verify: ${error.message}\n`);
}

function explainCommand(root, options) {
  if (!options.file) throw new UsageError('explain needs --file');
  const file = normalizeRelative(options.file);
  if (!isSafeRelative(file)) throw new UsageError('--file must be repository-relative');
  const config = loadConfig(root, options.config);
  assertRepositoryRoot(root);
  const discovery = discoverProject(root, config);
  return explainFile({
    file,
    config,
    discovery,
    graph: buildGraph({root, discovery, config}),
    regressionCases: loadRegressionCases(root).cases,
    coverageMap: loadCoverageMap(root),
    graphifyEdges: loadGraphifyEdges(root)
  });
}

export async function runCli(argv, {cwd = process.cwd(), env = process.env} = {}) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    printError(error, 'human');
    if (error instanceof UsageError) process.stdout.write(HELP);
    return error.exitCode ?? EXIT.ERROR;
  }
  const {command, options, action} = parsed;
  if (command === 'help') {
    process.stdout.write(HELP);
    return EXIT.OK;
  }
  if (command === 'version') {
    process.stdout.write(`${VERSION}\n`);
    return EXIT.OK;
  }
  if (command === 'providers') {
    const result = {schema: PROVIDER_SCHEMA, command: 'providers', providers: listProviders()};
    print(options.format === 'json' ? result : formatProviders(result), options.format);
    return EXIT.OK;
  }
  const root = path.resolve(cwd, options.root ?? '.');
  try {
    if (command === 'syntax') {
      assertRepositoryRoot(root);
      const scope = resolveScope({root, options});
      const runSyntax = (checkRoot) => {
        if (options.plan) {
          const result = planNodeSyntax({root: checkRoot, changes: scope.changes});
          print(options.format === 'json' ? result : formatStaticPlan(result), options.format);
          return EXIT.OK;
        }
        let result = runNodeSyntax({root: checkRoot, changes: scope.changes, timeoutSeconds: options.timeout ?? 30});
        if (options.baseline) {
          result = attachBaseline({root, result, baselineOption: options.baseline, changes: scope.changes});
        }
        print(options.format === 'json' ? result : formatStatic(result), options.format);
        if (result.baseline && result.baseline.status !== 'compatible') return EXIT.INCOMPLETE;
        if (result.status === 'passed' || result.status === 'no-files') return EXIT.OK;
        if (result.status === 'findings') return EXIT.TESTS_FAILED;
        return EXIT.INCOMPLETE;
      };
      if (options.staged) {
        const paths = scope.changes.filter((change) => change.status !== 'D').map((change) => change.path);
        return withStagedSnapshot(root, (snapshot) => runSyntax(snapshot.root), {paths});
      }
      return runSyntax(root);
    }
    if (command === 'static') {
      assertRepositoryRoot(root);
      const scope = resolveScope({root, options});
      const runStatic = (checkRoot, config) => {
        if (config.static_checks.length === 0) throw new ConfigError('No static_checks are configured');
        if (options.plan) {
          const result = planConfiguredStatic({root: checkRoot, changes: scope.changes, checks: config.static_checks});
          print(options.format === 'json' ? result : formatStaticPlan(result), options.format);
          return EXIT.OK;
        }
        assertToolVersions({root, config, env});
        let result = runConfiguredStatic({
          root: checkRoot,
          changes: scope.changes,
          checks: config.static_checks,
          timeoutSeconds: options.timeout ?? 30
        });
        result.config_sha256 = config.configSha256;
        if (options.baseline) {
          result = attachBaseline({
            root,
            result,
            baselineOption: options.baseline,
            changes: scope.changes,
            configSha256: config.configSha256
          });
        }
        print(options.format === 'json' ? result : formatStatic(result), options.format);
        if (result.baseline && result.baseline.status !== 'compatible') return EXIT.INCOMPLETE;
        if (result.status === 'passed' || result.status === 'no-files') return EXIT.OK;
        if (result.status === 'findings') return EXIT.TESTS_FAILED;
        return EXIT.INCOMPLETE;
      };
      if (options.staged) {
        return withStagedSnapshot(root, (snapshot) => runStatic(snapshot.root, loadStagedConfig(root, snapshot.root, options.config)));
      }
      return runStatic(root, loadConfig(root, options.config));
    }
    if (command === 'init') {
      const result = initProject({root, target: options.config ?? null, force: Boolean(options.force)});
      print(options.format === 'json' ? {schema: 'nidarium-verify-init/v1', ...result} : formatInit(result), options.format);
      return EXIT.OK;
    }
    if (command === 'doctor') {
      const result = diagnose({root, configPath: options.config ?? null, env});
      print(options.format === 'json' ? result : formatDoctor(result), options.format);
      return result.exit_code;
    }
    if (command === 'plan') {
      const plan = planVerification({root, configPath: options.config, options, env});
      print(options.format === 'json' ? plan : formatPlan(plan), options.format);
      return EXIT.OK;
    }
    if (command === 'run' || command === 'pre-commit') {
      if (options.report && options.noReport) throw new UsageError('--report and --no-report cannot be combined');
      const result = runVerification({
        root,
        configPath: options.config,
        options: command === 'pre-commit' ? {...options, staged: true} : options,
        env,
        report: options.report ?? null,
        noReport: Boolean(options.noReport),
        command
      });
      print(options.format === 'json' ? result.evidence : formatRun(result), options.format);
      return exitCodeForStatus(result.evidence.verification_status);
    }
    if (command === 'hook') {
      const result = action === 'install' ? installHook(root) : action === 'remove' ? removeHook(root) : hookStatus(root);
      print(options.format === 'json' ? result : formatHook(result), options.format);
      return EXIT.OK;
    }
    if (command === 'regression') {
      const result = regressionCommand(root, options, action);
      print(options.format === 'json' ? result : formatRegression(result), options.format);
      return EXIT.OK;
    }
    if (command === 'coverage') {
      const result = coverageCommand(root, options, action);
      print(options.format === 'json' ? result : formatCoverage(result), options.format);
      return EXIT.OK;
    }
    if (command === 'graphify') {
      const result = graphifyCommand(root, options, action);
      print(options.format === 'json' ? result : formatGraphify(result), options.format);
      return EXIT.OK;
    }
    if (command === 'history') {
      const result = {schema: 'nidarium-verify-history-list/v1', command: 'history', ...readHistory(root, {limit: options.limit ?? 20})};
      print(options.format === 'json' ? result : formatHistory(result), options.format);
      return EXIT.OK;
    }
    if (command === 'explain') {
      const result = explainCommand(root, options);
      print(options.format === 'json' ? result : formatExplain(result), options.format);
      return EXIT.OK;
    }
    if (command === 'verify-evidence') {
      if (!options.evidence) throw new UsageError('verify-evidence needs --evidence');
      const config = options.config || DEFAULT_CONFIG_NAMES.some((name) => fs.existsSync(path.join(root, name)))
        ? loadConfig(root, options.config)
        : null;
      const result = verifyEvidenceFile({
        file: path.resolve(cwd, options.evidence),
        root,
        config,
        requireDelivery: Boolean(options.requireDelivery),
        strictTools: Boolean(options.strictTools)
      });
      print(options.format === 'json'
        ? {valid: result.valid, reasons: result.reasons, content_digest: result.current_digest}
        : `${result.valid ? 'VALID' : 'INVALID'} ${options.evidence}${result.reasons.length ? `\n${result.reasons.join('\n')}` : ''}\n`, options.format);
      return result.valid ? EXIT.OK : EXIT.STALE;
    }
    throw new UsageError(`Unknown command ${command}`);
  } catch (error) {
    printError(error, options.format);
    return error.exitCode ?? EXIT.ERROR;
  }
}

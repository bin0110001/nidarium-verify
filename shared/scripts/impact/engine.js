import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {loadConfig} from './config.js';
import {ConfigError, ImpactError} from './errors.js';
import {addChangedPathsToDiscovery, discoverProject, discoverProjectFromFiles} from './discovery.js';
import {buildEvidence, writeEvidence} from './evidence.js';
import {assertRepositoryRoot, contentDigest} from './git.js';
import {buildGraph} from './graph.js';
import {runSelection} from './runner.js';
import {assertStagedAdapters, unsupportedStagedAdapters} from './providers.js';
import {acquireRunLock, releaseRunLock} from './lock.js';
import {loadCoverageMap} from './coverage.js';
import {appendHistory, historyRecord} from './history.js';
import {loadGraphifyEdges} from './graphify.js';
import {loadRegressionCases} from './regression.js';
import {buildImpactRepresentation} from './representation.js';
import {resolveScope} from './scopes.js';
import {selectTests} from './selector.js';
import {snapshotPath, writeSnapshot} from './snapshot.js';
import {stagedDigest, withStagedSnapshot} from './staged-snapshot.js';
import {toolchainIdentity, toolVersionMismatchDetail, toolVersionMismatches} from './toolchain.js';

export const PLAN_SCHEMA = 'nidarium-verify-plan/v1';
const STAGED_LOCAL_STATE_NOTE = 'Staged scope ignores worktree local selection state: regression cases, coverage map and Graphify edges are not read.';

export const EXIT = {
  OK: 0,
  ERROR: 1,
  NO_TESTS_DISCOVERED: 2,
  TESTS_FAILED: 3,
  CONFIG: 4,
  INCOMPLETE: 5,
  STALE: 6
};

export function exitCodeForStatus(status) {
  if (status === 'passed' || status === 'no-tests-required') return EXIT.OK;
  if (status === 'failed') return EXIT.TESTS_FAILED;
  if (status === 'incomplete') return EXIT.INCOMPLETE;
  if (status === 'no-tests-discovered') return EXIT.NO_TESTS_DISCOVERED;
  if (status === 'stale-workspace') return EXIT.STALE;
  return EXIT.ERROR;
}

// Load configuration from the staged snapshot when the path is in the
// repository. Report the repository path, not the disposable snapshot path.
export function loadStagedConfig(root, snapshotRoot, requested) {
  let loadRoot = snapshotRoot;
  let request = requested;
  if (requested) {
    if (path.isAbsolute(requested)) {
      const relative = path.relative(root, requested);
      if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
        request = relative;
      } else {
        loadRoot = root;
      }
    } else {
      const candidate = path.resolve(snapshotRoot, requested);
      if (candidate !== snapshotRoot && !candidate.startsWith(`${snapshotRoot}${path.sep}`)) {
        loadRoot = root;
      }
    }
  }
  let config;
  try {
    config = loadConfig(loadRoot, request);
  } catch (error) {
    if (error instanceof ConfigError) {
      error.message = error.message.split(snapshotRoot).join(root);
    }
    throw error;
  }
  if (loadRoot === snapshotRoot) {
    const relative = path.relative(snapshotRoot, config.configPath);
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
      config.configPath = path.join(root, relative);
    }
  }
  return config;
}

function selectedAdapters(config, selection) {
  const selectedComponents = new Set(selection.tests.map((test) => test.component));
  return config.components
    .filter((component) => selectedComponents.has(component.id))
    .map((component) => component.adapter);
}

function planFromSource({root, configPath = null, options = {}, env = process.env, snapshot = null, config: loadedConfig = null, providers = null}) {
  const started = performance.now();
  assertRepositoryRoot(root);
  const config = loadedConfig ?? (snapshot ? loadStagedConfig(root, snapshot.root, configPath) : loadConfig(root, configPath));
  const scope = resolveScope({root, options});
  const discovery = snapshot
    ? discoverProjectFromFiles(snapshot.root, config, snapshot.paths)
    : discoverProject(root, config);
  addChangedPathsToDiscovery(discovery, scope.changes);
  const graph = buildGraph({root: snapshot ? snapshot.root : root, toolRoot: root, discovery, config, env});
  const mode = options.mode ?? config.selection.default_mode;
  const regressionCases = snapshot ? [] : loadRegressionCases(root).cases;
  const coverageMap = snapshot ? null : loadCoverageMap(root);
  const graphifyEdges = snapshot ? null : loadGraphifyEdges(root);
  const selection = selectTests({config, discovery, graph, changes: scope.changes, mode, regressionCases, coverageMap, graphifyEdges});
  const selectionNotes = snapshot ? [...selection.notes, STAGED_LOCAL_STATE_NOTE] : selection.notes;
  const workspaceDigest = snapshot ? snapshot.digest : contentDigest(root).digest;
  const selectionMs = Math.round(performance.now() - started);
  const impact = buildImpactRepresentation({changes: scope.changes, graph, discovery, config});
  const unsupportedAdapters = snapshot
    ? unsupportedStagedAdapters(selectedAdapters(config, selection), providers)
    : [];
  const staged = snapshot
    ? {supported: unsupportedAdapters.length === 0, unsupported_adapters: unsupportedAdapters}
    : null;
  return {
    schema: PLAN_SCHEMA,
    command: 'plan',
    status: 'planned',
    mode,
    root,
    workspace: {content_digest: workspaceDigest},
    timing: {selection_ms: selectionMs},
    scope: scope.scope,
    changes: impact.changed_paths,
    impact,
    ...(staged ? {staged} : {}),
    selection: {
      mode: selection.mode,
      full_suite: selection.full_suite,
      tests: selection.tests,
      selected_count: selection.selected_count,
      total_count: selection.total_count,
      excluded_count: selection.excluded_count,
      fallbacks: selection.fallbacks,
      notes: selectionNotes,
      triggers: selection.triggers ?? []
    },
    config: {
      path: config.configPath,
      sha256: config.configSha256,
      version: config.configVersion,
      selection: config.selection,
      regression: config.regression
    },
    coverage_map: coverageMap ? {path: coverageMap.path, sha256: coverageMap.sha256, tests: coverageMap.tests.size} : null,
    graphify: graphifyEdges ? {path: graphifyEdges.path, sha256: graphifyEdges.sha256, edges: graphifyEdges.edges} : null,
    graph: {
      python: graph.python,
      dynamic_files: [...graph.dynamic].sort((left, right) => left.localeCompare(right, 'en')),
      unresolved_imports: [...graph.unresolved].sort((left, right) => left.localeCompare(right, 'en'))
    }
  };
}

export function planVerification(args) {
  if (args.options?.staged && !args.snapshot) {
    assertRepositoryRoot(args.root);
    return withStagedSnapshot(args.root, (snapshot) => planFromSource({...args, snapshot}));
  }
  return planFromSource(args);
}

export function runVerification(args) {
  const lock = acquireRunLock(args.root);
  try {
    return args.options?.staged ? executeStagedRun(args) : executeRun(args);
  } finally {
    releaseRunLock(lock);
  }
}

function assertExpectedToolVersions({root, config, env}) {
  const mismatches = toolVersionMismatches({root, config, env});
  if (mismatches.length > 0) {
    throw new ConfigError(`Expected tool versions do not match: ${mismatches.map(toolVersionMismatchDetail).join('; ')}`);
  }
}

function executeRun({root, configPath = null, options = {}, env = process.env, report = null, noReport = false, command = 'run'}) {
  const plan = planVerification({root, configPath, options, env});
  const digestBefore = contentDigest(root);
  if (plan.workspace.content_digest !== digestBefore.digest) {
    throw new ImpactError('The workspace changed while impact analysis was being planned; retry when it is stable', EXIT.STALE);
  }
  const config = loadConfig(root, configPath);
  assertExpectedToolVersions({root, config, env});
  const execution = runSelection({root, config, selection: plan.selection, env, timeout: options.timeout ?? null});
  const digestAfter = contentDigest(root);
  const evidence = buildEvidence({
    root,
    command,
    scope: plan.scope,
    changes: plan.changes,
    selection: plan.selection,
    execution,
    config,
    digestBefore,
    digestAfter,
    timing: plan.timing,
    toolchain: toolchainIdentity({root, config, env})
  });
  let evidenceFile = null;
  if (!noReport) {
    evidenceFile = report || path.join(root, '.nidarium-verify', 'evidence.json');
    writeEvidence(evidenceFile, evidence);
  }
  appendHistory(root, historyRecord({evidence, evidenceFile, root}));
  let snapshot = null;
  if (evidence.verification_status === 'passed' || evidence.verification_status === 'no-tests-required') {
    snapshot = writeSnapshot(root, {
      head: digestAfter.head,
      contentDigest: digestAfter.digest,
      fileHashes: digestAfter.file_hashes,
      scope: plan.scope,
      configSha256: config.configSha256
    });
  }
  return {plan, evidence, evidenceFile, snapshot, snapshotFile: snapshotPath(root)};
}

// Plan and run selected Node, pytest, command, Vitest, Jest, Playwright, .NET,
// Cargo or Godot tests against one disposable copy of the staged index, not
// the worktree. Configuration, discovery and the graph come from the snapshot;
// the Python interpreter, configured command executables, the .NET SDK, Cargo,
// Godot and node_modules tools still come from the worktree or host. A staged
// Godot run imports the disposable snapshot before it runs GdUnit4. Evidence
// records the tested snapshot digest and becomes stale when the index changes
// during execution. Incremental snapshots are not updated.
function executeStagedRun({root, configPath = null, options = {}, env = process.env, report = null, noReport = false, command = 'run'}) {
  assertRepositoryRoot(root);
  return withStagedSnapshot(root, (snapshot) => {
    const config = loadStagedConfig(root, snapshot.root, configPath);
    assertExpectedToolVersions({root, config, env});
    const plan = planFromSource({root, configPath, options: {...options, staged: true}, env, snapshot, config});
    assertStagedAdapters(selectedAdapters(config, plan.selection));
    const execution = runSelection({
      root: snapshot.root,
      toolRoot: root,
      config,
      selection: plan.selection,
      env,
      timeout: options.timeout ?? null,
      staged: true
    });
    const digestAfter = stagedDigest(root);
    const evidence = buildEvidence({
      root,
      command,
      scope: plan.scope,
      changes: plan.changes,
      selection: plan.selection,
      execution,
      config,
      digestBefore: {digest: snapshot.digest, head: plan.scope.head},
      digestAfter: {digest: digestAfter, head: plan.scope.head},
      timing: plan.timing,
      toolchain: toolchainIdentity({root, config, env}),
      snapshot: {kind: 'staged-index', digest: snapshot.digest, files: snapshot.files}
    });
    let evidenceFile = null;
    if (!noReport) {
      evidenceFile = report || path.join(root, '.nidarium-verify', 'evidence-staged.json');
      writeEvidence(evidenceFile, evidence);
    }
    appendHistory(root, historyRecord({evidence, evidenceFile, root}));
    return {plan, evidence, evidenceFile, snapshot: null, snapshotFile: null};
  });
}

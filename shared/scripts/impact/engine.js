import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {loadConfig} from './config.js';
import {ConfigError, ImpactError} from './errors.js';
import {addChangedPathsToDiscovery, discoverProject} from './discovery.js';
import {buildEvidence, writeEvidence} from './evidence.js';
import {assertRepositoryRoot, contentDigest} from './git.js';
import {buildGraph} from './graph.js';
import {runSelection} from './runner.js';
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
import {toolchainIdentity} from './toolchain.js';

export const PLAN_SCHEMA = 'nidarium-verify-plan/v1';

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

export function planVerification({root, configPath = null, options = {}, env = process.env}) {
  const started = performance.now();
  const config = loadConfig(root, configPath);
  assertRepositoryRoot(root);
  const scope = resolveScope({root, options});
  const discovery = discoverProject(root, config);
  addChangedPathsToDiscovery(discovery, scope.changes);
  const graph = buildGraph({root, discovery, config, env});
  const mode = options.mode ?? config.selection.default_mode;
  const regressionCases = loadRegressionCases(root).cases;
  const coverageMap = loadCoverageMap(root);
  const graphifyEdges = loadGraphifyEdges(root);
  const selection = selectTests({config, discovery, graph, changes: scope.changes, mode, regressionCases, coverageMap, graphifyEdges});
  const workspaceDigest = contentDigest(root).digest;
  const selectionMs = Math.round(performance.now() - started);
  const impact = buildImpactRepresentation({changes: scope.changes, graph, discovery, config});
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
    selection: {
      mode: selection.mode,
      full_suite: selection.full_suite,
      tests: selection.tests,
      selected_count: selection.selected_count,
      total_count: selection.total_count,
      excluded_count: selection.excluded_count,
      fallbacks: selection.fallbacks,
      notes: selection.notes,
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

export function runVerification(args) {
  const lock = acquireRunLock(args.root);
  try {
    return args.options?.staged ? executeStagedRun(args) : executeRun(args);
  } finally {
    releaseRunLock(lock);
  }
}

function executeRun({root, configPath = null, options = {}, env = process.env, report = null, noReport = false, command = 'run'}) {
  const plan = planVerification({root, configPath, options, env});
  const digestBefore = contentDigest(root);
  if (plan.workspace.content_digest !== digestBefore.digest) {
    throw new ImpactError('The workspace changed while impact analysis was being planned; retry when it is stable', EXIT.STALE);
  }
  const config = loadConfig(root, configPath);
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

// Run selected Node tests against a disposable copy of the staged index, not the
// worktree. Evidence records the tested snapshot digest and becomes stale when
// the index changes during execution. Incremental snapshots are not updated.
function executeStagedRun({root, configPath = null, options = {}, env = process.env, report = null, noReport = false, command = 'run'}) {
  const config = loadConfig(root, configPath);
  assertRepositoryRoot(root);
  const plan = planVerification({root, configPath, options: {...options, staged: true}, env});
  const selected = new Set(plan.selection.tests.map((test) => test.component));
  const blocked = config.components
    .filter((component) => selected.has(component.id) && component.adapter !== 'node')
    .map((component) => `${component.id} (${component.adapter})`);
  if (blocked.length > 0) {
    throw new ConfigError(`Staged execution supports only the Node adapter; selected components need another adapter: ${blocked.join(', ')}`);
  }
  const snapshotOptions = plan.selection.tests.length === 0 ? {paths: []} : {};
  return withStagedSnapshot(root, (snapshot) => {
    const execution = runSelection({
      root: snapshot.root,
      config,
      selection: plan.selection,
      env,
      timeout: options.timeout ?? null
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
      evidenceFile = report || path.join(root, '.nidarium-verify', 'evidence.json');
      writeEvidence(evidenceFile, evidence);
    }
    appendHistory(root, historyRecord({evidence, evidenceFile, root}));
    return {plan, evidence, evidenceFile, snapshot: null, snapshotFile: null};
  }, snapshotOptions);
}

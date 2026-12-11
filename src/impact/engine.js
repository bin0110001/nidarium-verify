import path from 'node:path';
import {loadConfig} from './config.js';
import {ImpactError} from './errors.js';
import {addChangedPathsToDiscovery, discoverProject} from './discovery.js';
import {buildEvidence, writeEvidence} from './evidence.js';
import {assertRepositoryRoot, contentDigest} from './git.js';
import {buildBaselineGraph, buildGraph} from './graph.js';
import {runSelection} from './runner.js';
import {resolveScope} from './scopes.js';
import {selectTests} from './selector.js';
import {snapshotPath, writeSnapshot} from './snapshot.js';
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
  const config = loadConfig(root, configPath);
  assertRepositoryRoot(root);
  const scope = resolveScope({root, options});
  const discovery = discoverProject(root, config);
  addChangedPathsToDiscovery(discovery, scope.changes);
  const graph = buildGraph({root, discovery, config, env});
  const needsBaseline = scope.changes.some((change) => change.status === 'D' || change.status === 'R');
  const baseline = needsBaseline
    ? buildBaselineGraph({root, revision: scope.baseRevision, discovery, config, env})
    : null;
  const mode = options.mode ?? config.selection.default_mode;
  const selection = selectTests({config, discovery, graph, baseline, changes: scope.changes, mode});
  return {
    schema: PLAN_SCHEMA,
    command: 'plan',
    status: 'planned',
    mode,
    root,
    workspace: {content_digest: contentDigest(root).digest},
    scope: scope.scope,
    changes: [...scope.changes].sort((left, right) => left.path.localeCompare(right.path, 'en')).map((change) => ({
      status: change.status,
      path: change.path,
      old_path: change.oldPath ?? null
    })),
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
    graph: {
      python: graph.python,
      baseline: baseline ? {revision: baseline.revision, truncated: baseline.truncated, python: baseline.python} : null,
      dynamic_files: [...graph.dynamic].sort((left, right) => left.localeCompare(right, 'en')),
      unresolved_imports: [...graph.unresolved.keys()].sort((left, right) => left.localeCompare(right, 'en'))
    }
  };
}

export function runVerification({
  root,
  configPath = null,
  options = {},
  env = process.env,
  report = null,
  noReport = false,
  signingKey = null
}) {
  let plan = planVerification({root, configPath, options, env});
  let digestBefore = contentDigest(root);
  if (plan.workspace?.content_digest !== digestBefore.digest) {
    plan = planVerification({root, configPath, options, env});
    digestBefore = contentDigest(root);
  }
  if (plan.workspace?.content_digest !== digestBefore.digest) {
    throw new ImpactError('The workspace changed while impact analysis was being planned; retry when it is stable', EXIT.STALE);
  }
  const config = loadConfig(root, configPath);
  const execution = runSelection({root, config, selection: plan.selection, env, timeout: options.timeout ?? null});
  const digestAfter = contentDigest(root);
  const evidence = buildEvidence({
    root,
    command: 'run',
    scope: plan.scope,
    changes: plan.changes,
    selection: plan.selection,
    execution,
    config,
    digestBefore,
    digestAfter,
    toolchain: toolchainIdentity({root, config, env}),
    signingKey
  });
  let evidenceFile = null;
  if (!noReport) {
    evidenceFile = report || path.join(root, '.nidarium-verify', 'evidence.json');
    writeEvidence(evidenceFile, evidence);
  }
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

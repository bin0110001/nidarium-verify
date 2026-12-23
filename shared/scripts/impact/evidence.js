import fs from 'node:fs';
import path from 'node:path';
import {loadConfig} from './config.js';
import {contentDigest, indexBlobs, indexEntries} from './git.js';
import {findPython} from './python.js';
import {componentAdapterTool} from './runner.js';
import {stagedDigest, withStagedSnapshot} from './staged-snapshot.js';
import {normalizeRelative, sha256, writeJsonAtomic} from './util.js';

export const EVIDENCE_SCHEMA = 'nidarium-verify-evidence/v1';

export function buildEvidence({
  root,
  command,
  scope,
  changes,
  selection,
  execution,
  config,
  digestBefore,
  digestAfter,
  timing,
  toolchain,
  snapshot = null
}) {
  const stable = digestBefore.digest === digestAfter.digest;
  return {
    schema: EVIDENCE_SCHEMA,
    command,
    created_at: new Date().toISOString(),
    verification_status: stable ? execution.status : 'stale-workspace',
    scope: {
      kind: scope.kind,
      delivery: Boolean(scope.delivery),
      incremental: Boolean(scope.incremental),
      head: scope.head ?? null,
      base: scope.base ?? null,
      merge_base: scope.merge_base ?? null,
      snapshot_head: scope.snapshot_head ?? null
    },
    workspace: {
      root,
      head: digestAfter.head,
      content_digest_before: digestBefore.digest,
      content_digest: digestAfter.digest,
      stable
    },
    config: {
      path: config.configPath,
      sha256: config.configSha256,
      version: config.configVersion,
      selection: config.selection,
      regression: config.regression
    },
    changes: changes.map((change) => ({status: change.status, path: change.path, old_path: change.old_path ?? null})),
    ...(snapshot ? {snapshot} : {}),
    selection: {
      mode: selection.mode,
      full_suite: selection.full_suite,
      selected: selection.tests.map((test) => ({
        path: test.path,
        component: test.component,
        reasons: test.reasons
      })),
      selected_count: selection.selected_count,
      total_count: selection.total_count,
      excluded_count: selection.excluded_count,
      fallbacks: selection.fallbacks,
      notes: selection.notes
    },
    execution,
    timing: {selection_ms: timing.selection_ms},
    toolchain
  };
}

export function writeEvidence(file, evidence) {
  return writeJsonAtomic(file, evidence);
}

export function toolIdentityLabel(tool) {
  return `${tool.name ?? 'unknown'} ${tool.version ?? 'unknown'} (${tool.source ?? 'unknown'})`;
}

export function pythonIdentityLabel(python) {
  return python?.available
    ? toolIdentityLabel({name: 'python', version: python.version, source: python.source})
    : 'python unavailable';
}

export function toolDriftDetail(entry) {
  if (entry.toolchain) return `toolchain ${entry.toolchain}: ${pythonIdentityLabel(entry.recorded)} -> ${pythonIdentityLabel(entry.current)}`;
  if (!entry.current) return `${entry.component}: recorded ${toolIdentityLabel(entry.recorded)} is not in the current configuration`;
  return `${entry.component}: ${toolIdentityLabel(entry.recorded)} -> ${toolIdentityLabel(entry.current)}`;
}

// Use the staged configuration for staged evidence so tool drift does not
// depend on the worktree configuration. Fall back to the provided config.
export function evidenceConfigFor(evidence, {root, config = null}) {
  if (evidence?.snapshot?.kind !== 'staged-index' || !evidence.config?.path) return config;
  const relative = normalizeRelative(path.relative(root, evidence.config.path));
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return config;
  try {
    return withStagedSnapshot(root, ({root: snapshotRoot}) => loadConfig(snapshotRoot, relative), {paths: [relative]});
  } catch {
    return config;
  }
}

// Compare resolved tools with every recorded component and the Python
// toolchain. Missing current components are reported as drift.
export function evidenceToolDrift(evidence, {root, config = null, env = process.env}) {
  if (!config) return [];
  const components = new Map(config.components.map((component) => [component.id, component]));
  const drift = [];
  for (const entry of evidence.execution?.components ?? []) {
    const tool = entry.tool;
    if (!tool) continue;
    const component = components.get(entry.component);
    if (!component) {
      drift.push({component: entry.component, recorded: tool, current: null});
      continue;
    }
    const current = componentAdapterTool({root, config, component, env});
    if (tool.name !== current.name || tool.version !== current.version || tool.source !== current.source) {
      drift.push({component: entry.component, recorded: tool, current});
    }
  }
  const recordedPython = evidence.toolchain?.python;
  if (recordedPython) {
    const foundPython = findPython({root, config, env});
    const currentPython = {
      available: Boolean(foundPython),
      version: foundPython?.version ?? null,
      source: foundPython?.source ?? null
    };
    if (Boolean(recordedPython.available) !== currentPython.available
      || recordedPython.version !== currentPython.version
      || recordedPython.source !== currentPython.source) {
      drift.push({toolchain: 'python', recorded: recordedPython, current: currentPython});
    }
  }
  return drift;
}

export function verifyEvidenceFile({file, root, config = null, requireDelivery = false, strictTools = false, env = process.env}) {
  const reasons = [];
  let evidence;
  try {
    evidence = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    return {valid: false, reasons: [`Cannot read evidence: ${error.message}`], evidence: null};
  }
  if (evidence.schema !== EVIDENCE_SCHEMA) reasons.push(`Unexpected evidence schema: ${evidence.schema}`);
  if (evidence.verification_status !== 'passed') reasons.push(`Verification status is ${evidence.verification_status}, not passed`);
  if (evidence.workspace?.stable !== true) reasons.push('The workspace changed during verification');
  if (requireDelivery && evidence.scope?.delivery !== true) reasons.push('Evidence is not delivery-scope evidence');
  if (evidence.workspace?.root) {
    const recorded = path.resolve(evidence.workspace.root);
    const current = path.resolve(root);
    const same = process.platform === 'win32' ? recorded.toLowerCase() === current.toLowerCase() : recorded === current;
    if (!same) reasons.push(`Evidence was produced in a different workspace (${recorded})`);
  }
  const staged = evidence.snapshot?.kind === 'staged-index';
  if (staged && evidence.snapshot.digest !== evidence.workspace?.content_digest) {
    reasons.push('Staged evidence snapshot digest does not match the recorded content digest');
  }
  let stagedConfigSha = null;
  if (staged && evidence.config?.path) {
    const relative = normalizeRelative(path.relative(root, evidence.config.path));
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
      const entry = indexEntries(root).find((item) => item.path === relative);
      if (entry) stagedConfigSha = `sha256:${sha256(indexBlobs(root, [entry.sha]).get(entry.sha))}`;
    }
  }
  const current = staged ? {digest: stagedDigest(root)} : contentDigest(root);
  if (evidence.workspace?.content_digest !== current.digest) {
    const tested = evidence.workspace?.content_digest ?? 'unknown';
    reasons.push(staged
      ? `Evidence is stale: tested staged content ${tested} differs from the current staged index ${current.digest}`
      : `Evidence is stale: tested content ${tested} differs from ${current.digest}`);
  }
  const sameConfigPath = config && evidence.config?.path
    && path.resolve(config.configPath) === path.resolve(evidence.config.path);
  const expectedConfigSha = stagedConfigSha && (!config || sameConfigPath) ? stagedConfigSha : config?.configSha256 ?? null;
  if (expectedConfigSha && evidence.config?.sha256 !== expectedConfigSha) reasons.push('Evidence was produced with a different selection configuration');
  if (evidence.config?.path && !fs.existsSync(evidence.config.path) && !stagedConfigSha) {
    reasons.push(`Selection configuration is missing: ${evidence.config.path}`);
  }
  if (strictTools) {
    const driftConfig = evidenceConfigFor(evidence, {root, config});
    if (!driftConfig) reasons.push('Strict tool check needs a selection configuration');
    else {
      for (const entry of evidenceToolDrift(evidence, {root, config: driftConfig, env})) {
        if (entry.toolchain) reasons.push(`Resolved toolchain changed for ${entry.toolchain}: ${pythonIdentityLabel(entry.recorded)} -> ${pythonIdentityLabel(entry.current)}`);
        else if (!entry.current) reasons.push(`Recorded component ${entry.component} is not in the current configuration`);
        else reasons.push(`Resolved tool changed for component ${entry.component}: ${toolIdentityLabel(entry.recorded)} -> ${toolIdentityLabel(entry.current)}`);
      }
    }
  }
  return {valid: reasons.length === 0, reasons, evidence, current_digest: current.digest};
}

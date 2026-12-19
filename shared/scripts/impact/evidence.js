import fs from 'node:fs';
import path from 'node:path';
import {contentDigest, indexBlobs, indexEntries} from './git.js';
import {stagedDigest} from './staged-snapshot.js';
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

export function verifyEvidenceFile({file, root, config = null, requireDelivery = false}) {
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
  return {valid: reasons.length === 0, reasons, evidence, current_digest: current.digest};
}

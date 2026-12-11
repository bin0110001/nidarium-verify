import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {contentDigest} from './git.js';

export const EVIDENCE_SCHEMA = 'nidarium-verify-evidence/v1';

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function withoutSignature(evidence) {
  const {signature, ...rest} = evidence;
  return rest;
}

export function signEvidence(evidence, key) {
  return `hmac-sha256:${crypto.createHmac('sha256', key).update(canonicalJson(withoutSignature(evidence))).digest('hex')}`;
}

export function verifyEvidenceSignature(evidence, key) {
  if (!evidence.signature || !key) return false;
  const expected = signEvidence(evidence, key);
  const left = Buffer.from(String(evidence.signature));
  const right = Buffer.from(expected);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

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
  toolchain,
  signingKey = null
}) {
  const stable = digestBefore.digest === digestAfter.digest;
  const status = !stable ? 'stale-workspace' : execution.status;
  const evidence = {
    schema: EVIDENCE_SCHEMA,
    command,
    created_at: new Date().toISOString(),
    verification_status: status,
    scope: {
      kind: scope.kind,
      delivery: Boolean(scope.delivery),
      incremental: Boolean(scope.incremental),
      head: scope.head ?? null,
      base: scope.base ?? null,
      merge_base: scope.merge_base ?? null,
      snapshot_head: scope.snapshot_head ?? null,
      from: scope.from ?? null,
      to: scope.to ?? null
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
    changes: changes.map((change) => ({status: change.status, path: change.path, old_path: change.oldPath ?? change.old_path ?? null})),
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
    toolchain,
    authority: {
      producer: 'nidarium-verify',
      trusted_boundary: Boolean(signingKey),
      note: 'An unsigned local run is evidence, not authorization for a required check.'
    },
    signature: null
  };
  if (signingKey) evidence.signature = signEvidence(evidence, signingKey);
  return evidence;
}

export function writeEvidence(file, evidence) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  return file;
}

export function verifyEvidenceFile({file, root, config = null, requireDelivery = false, signingKey = null, requireTrusted = false}) {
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
  if (requireDelivery && evidence.scope?.delivery !== true) reasons.push('Evidence is incremental or working-tree evidence, not delivery-scope evidence');
  if (requireTrusted) {
    if (!signingKey) reasons.push('A signing key is required to accept trusted evidence');
    else if (!verifyEvidenceSignature(evidence, signingKey)) reasons.push('Evidence signature is missing or invalid');
  }
  if (evidence.workspace?.root) {
    const recorded = path.resolve(evidence.workspace.root);
    const current = path.resolve(root);
    const same = process.platform === 'win32' ? recorded.toLowerCase() === current.toLowerCase() : recorded === current;
    if (!same) reasons.push(`Evidence was produced in a different workspace (${recorded})`);
  }
  const current = contentDigest(root);
  if (evidence.workspace?.content_digest !== current.digest) {
    reasons.push(`Evidence is stale: tested content ${evidence.workspace?.content_digest ?? 'unknown'} differs from ${current.digest}`);
  }
  if (config && evidence.config?.sha256 !== config.configSha256) reasons.push('Evidence was produced with a different selection configuration');
  if (evidence.config?.path && !fs.existsSync(evidence.config.path)) reasons.push(`Selection configuration is missing: ${evidence.config.path}`);
  return {valid: reasons.length === 0, reasons, evidence, current_digest: current.digest};
}

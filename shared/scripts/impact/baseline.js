import fs from 'node:fs';
import {findingFingerprint} from './finding-identity.js';
import {STATIC_SCHEMA} from './providers.js';
import {isSafeRelative, normalizeRelative, sha256Text} from './util.js';

export const BASELINE_COMPARISON_SCHEMA = 'nidarium-verify-baseline-comparison/v1';
const SEVERITY_RANK = {info: 1, warning: 2, error: 3};

function withFingerprint(finding) {
  return {...finding, fingerprint: findingFingerprint(finding)};
}

function compareClassifications(left, right) {
  return left.finding.path.localeCompare(right.finding.path, 'en') ||
    (left.finding.range?.start?.line ?? 0) - (right.finding.range?.start?.line ?? 0) ||
    (left.finding.range?.start?.column ?? 0) - (right.finding.range?.start?.column ?? 0) ||
    left.finding.rule.localeCompare(right.finding.rule, 'en') ||
    left.finding.message.localeCompare(right.finding.message, 'en') ||
    left.classification.localeCompare(right.classification, 'en');
}

export function loadStaticBaseline(file) {
  if (!fs.existsSync(file)) {
    return {status: 'missing', reason: `baseline file was not found: ${file}`, baseline: null, sha256: null};
  }
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    return {status: 'incompatible', reason: `baseline file cannot be read: ${error.message}`, baseline: null, sha256: null};
  }
  let baseline;
  try {
    baseline = JSON.parse(raw);
  } catch (error) {
    return {status: 'incompatible', reason: `baseline file is not valid JSON: ${error.message}`, baseline: null, sha256: null};
  }
  return {status: 'loaded', reason: null, baseline, sha256: sha256Text(raw)};
}

function isToolIdentity(tool) {
  return Boolean(tool) && typeof tool === 'object' && !Array.isArray(tool) &&
    typeof tool.name === 'string' && tool.name !== '' &&
    typeof tool.source === 'string' && tool.source !== '' &&
    (tool.version === null || (typeof tool.version === 'string' && tool.version !== ''));
}

function baselineToolIssue(baseline, result) {
  if (result.tools === undefined) return null;
  const saved = baseline.tools;
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
    return 'baseline has no recorded tool identity';
  }
  for (const [check, tool] of Object.entries(saved)) {
    if (!isToolIdentity(tool)) {
      return `baseline tool identity for ${check} is invalid`;
    }
  }
  for (const [index, finding] of baseline.findings.entries()) {
    if (!Object.hasOwn(saved, finding.rule)) {
      return `baseline finding ${index} has no recorded tool identity for ${finding.rule}`;
    }
  }
  for (const [check, current] of Object.entries(result.tools)) {
    if (!Object.hasOwn(saved, check)) continue;
    const tool = saved[check];
    if (tool.name !== current.name || tool.version !== current.version || tool.source !== current.source) {
      return `baseline tool identity for ${check} does not match the current tool (saved ${tool.name} ${tool.version ?? 'unknown'} from ${tool.source}, current ${current.name} ${current.version ?? 'unknown'} from ${current.source})`;
    }
  }
  return null;
}

function baselineIssue(baseline, result, configSha256) {
  if (!baseline || typeof baseline !== 'object' || Array.isArray(baseline)) return 'baseline must be a JSON object';
  if (baseline.schema !== STATIC_SCHEMA) {
    return `baseline schema is ${JSON.stringify(baseline.schema ?? null)}, expected ${STATIC_SCHEMA}`;
  }
  if (!baseline.provider ||
      baseline.provider.id !== result.provider.id ||
      baseline.provider.version !== result.provider.version ||
      baseline.provider.category !== result.provider.category) {
    return 'baseline provider does not match the current provider';
  }
  if (result.analyzer) {
    if (!baseline.analyzer ||
        baseline.analyzer.id !== result.analyzer.id ||
        baseline.analyzer.version !== result.analyzer.version) {
      return 'baseline analyzer does not match the current analyzer';
    }
  } else if (baseline.analyzer) {
    return 'baseline has an analyzer identity that the current provider does not report';
  }
  if (configSha256 !== null && (typeof baseline.config_sha256 !== 'string' || baseline.config_sha256 !== configSha256)) {
    return 'baseline configuration digest does not match';
  }
  if (!Array.isArray(baseline.findings)) return 'baseline findings must be a list';
  for (const [index, finding] of baseline.findings.entries()) {
    const where = `baseline findings[${index}]`;
    if (!finding || typeof finding !== 'object' || Array.isArray(finding)) return `${where} must be an object`;
    for (const key of ['provider', 'rule', 'severity', 'path', 'message']) {
      if (typeof finding[key] !== 'string' || finding[key] === '') return `${where}.${key} must be a non-empty string`;
    }
    if (finding.provider !== result.provider.id) return `${where}.provider must be ${result.provider.id}`;
    if (!SEVERITY_RANK[finding.severity]) return `${where}.severity must be info, warning or error`;
    if (finding.path !== normalizeRelative(finding.path) || !isSafeRelative(finding.path)) {
      return `${where}.path must be a normalized repository-relative path`;
    }
  }
  const toolIssue = baselineToolIssue(baseline, result);
  if (toolIssue) return toolIssue;
  return null;
}

export function compareStaticBaseline({
  result,
  baseline,
  baselinePath,
  baselineProblem = null,
  baselineSha256 = null,
  changes = [],
  configSha256 = null
}) {
  const current = result.findings.map(withFingerprint);
  const indeterminate = (status, reason) => ({
    schema: BASELINE_COMPARISON_SCHEMA,
    path: baselinePath,
    status,
    reason,
    sha256: baselineSha256,
    config_sha256: configSha256,
    classifications: current.map((finding) => ({finding, classification: 'indeterminate', reason}))
  });

  if (baselineProblem) return indeterminate(baselineProblem.status, baselineProblem.reason);
  const issue = baselineIssue(baseline, result, configSha256);
  if (issue) return indeterminate('incompatible', issue);

  const baselineByFingerprint = new Map();
  for (const finding of baseline.findings) {
    const normalized = withFingerprint(finding);
    const bucket = baselineByFingerprint.get(normalized.fingerprint) ?? [];
    bucket.push(normalized);
    baselineByFingerprint.set(normalized.fingerprint, bucket);
  }
  const renamedFrom = new Map();
  const renamedTo = new Map();
  for (const change of changes) {
    const oldPath = change.oldPath ?? change.old_path;
    if (oldPath) {
      renamedFrom.set(change.path, oldPath);
      renamedTo.set(oldPath, change.path);
    }
  }

  const classifications = [];
  for (const finding of current) {
    let matched = null;
    for (const path of [finding.path, renamedFrom.get(finding.path)].filter(Boolean)) {
      const bucket = baselineByFingerprint.get(fingerprintAtPath(finding, path));
      if (bucket?.length) {
        matched = bucket.shift();
        break;
      }
    }
    if (!matched) {
      classifications.push({finding, classification: 'new'});
      continue;
    }
    const worse = (SEVERITY_RANK[finding.severity] ?? 0) > (SEVERITY_RANK[matched.severity] ?? 0);
    classifications.push({finding, classification: worse ? 'worsened' : 'unchanged'});
  }

  const complete = !['missing-tool', 'parser-failure', 'incomplete', 'unsupported'].includes(result.status);
  const checked = new Set(result.checked);
  for (const bucket of baselineByFingerprint.values()) {
    for (const finding of bucket) {
      const target = renamedTo.get(finding.path) ?? finding.path;
      if (complete && checked.has(target)) {
        classifications.push({finding, classification: 'resolved'});
      } else {
        classifications.push({
          finding,
          classification: 'indeterminate',
          reason: complete ? 'file was not analyzed in this run' : `analysis ended with status ${result.status}`
        });
      }
    }
  }
  classifications.sort(compareClassifications);
  return {
    schema: BASELINE_COMPARISON_SCHEMA,
    path: baselinePath,
    status: 'compatible',
    reason: null,
    sha256: baselineSha256,
    config_sha256: configSha256,
    classifications
  };
}

function fingerprintAtPath(finding, path) {
  return findingFingerprint({...finding, path});
}

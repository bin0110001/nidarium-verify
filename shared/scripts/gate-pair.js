import {createHash} from 'node:crypto';
import {record} from './gate-data.js';
import {validGatePlan, validateGateEvidence} from './gate-evidence.js';

const roles = ['candidate', 'integration'];
const contextKeys = ['repository', 'base', 'head', ...roles];
const planKeys = ['policy', 'runner', 'environment', 'selected', 'mandatory', 'requiredCases'];
const exact = (value, keys) => record(value) && Object.keys(value).length === keys.length &&
  keys.every(key => Object.hasOwn(value, key));

// REQ-AW-VERIFY. The independent host resolves these inputs at capture and
// resolves them again at decision time. Never derive them from an observation.
export function planGatePair(context, policies) {
  if (!exact(context, contextKeys) || !contextKeys.every(key =>
    typeof context[key] === 'string' && context[key].trim()) || !exact(policies, roles)) return null;

  const {repository, base, head, candidate, integration} = context;
  const plans = {};
  for (const role of roles) {
    const policy = policies[role];
    if (!exact(policy, planKeys)) return null;
    const plan = {...policy, base, tree: context[role]};
    if (!validGatePlan(plan)) return null;
    // A different role, repository, repair or companion tree invalidates
    // reuse even if this role's tested tree has identical content.
    plan.policy = createHash('sha256').update(JSON.stringify([
      'nidarium-verify-pair/v1', repository, head, candidate, integration, role, policy.policy
    ])).digest('hex');
    plans[role] = structuredClone(plan);
  }
  return plans;
}

// Only accept observations from an authenticated host channel. This checks
// consistency, not authorship, and grants no execution or release authority.
export function validateGatePair(context, policies, observations) {
  const plans = planGatePair(context, policies);
  if (!plans) return {valid: false, reasons: ['invalid-policy']};
  const envelope = record(observations) && Object.keys(observations).every(key => roles.includes(key));
  const results = {};
  const reasons = envelope ? [] : ['invalid-evidence'];
  for (const role of roles) {
    const proof = envelope && Object.hasOwn(observations, role) ? observations[role] : null;
    const result = validateGateEvidence(plans[role], proof);
    results[role] = result;
    if (!result.valid) reasons.push('invalid-' + role);
  }
  return {valid: !reasons.length, reasons, ...results};
}

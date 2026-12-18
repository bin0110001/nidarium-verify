import {isDeepStrictEqual} from 'node:util';
import {list, record} from './gate-data.js';

const identity = ['base', 'tree', 'policy', 'runner', 'environment'];
const gates = ['selected', 'mandatory', 'requiredCases'];
const id = value => typeof value === 'string' && value.trim().length > 0;
const ids = values => list(values) && values.every(id) && new Set(values).size === values.length;
const caseLists = required => record(required) && Object.values(required).every(ids);

const only = (value, keys) => record(value) && Object.keys(value).every(key => keys.includes(key));

function checkRun(run, required, reasons) {
  if (run.exit !== 0) reasons.add('process-failure');
  if (run.complete !== true) reasons.add('incomplete-output');
  if (!list(run.cases) || !run.cases.length) {
    reasons.add('no-verdicts');
    return;
  }

  const seen = new Set();
  const totals = {tests: run.cases.length, pass: 0, fail: 0, skipped: 0, cancelled: 0};
  for (const item of run.cases) {
    if (!only(item, ['id', 'status']) || !id(item.id)) {
      reasons.add('invalid-case');
      continue;
    }
    if (seen.has(item.id)) reasons.add('duplicate-case');
    seen.add(item.id);
    switch (item.status) {
      case 'passed': totals.pass++; break;
      case 'failed': totals.fail++; reasons.add('failed-case'); break;
      case 'skipped': totals.skipped++; reasons.add('skipped-case'); break;
      case 'cancelled': totals.cancelled++; reasons.add('cancelled-case'); break;
      default: reasons.add('invalid-case');
    }
  }
  if (required.some(name => !seen.has(name))) reasons.add('missing-case');
  if (!only(run.counts, Object.keys(totals))) {
    reasons.add('invalid-evidence');
    return;
  }
  for (const [key, total] of Object.entries(totals)) {
    const count = run.counts[key];
    if (!Number.isSafeInteger(count) || count < 0) reasons.add('incomplete-summary');
    else if (count !== total) reasons.add('contradictory-summary');
  }
}

export function validGatePlan(expected) {
  if (!only(expected, [...identity, ...gates]) || !identity.every(key => id(expected[key])) ||
      !ids(expected.selected) || !ids(expected.mandatory)) return false;
  const suites = new Set([...expected.selected, ...expected.mandatory]);
  return suites.size > 0 && caseLists(expected.requiredCases) &&
    Object.keys(expected.requiredCases).every(suite => suites.has(suite));
}

// The caller supplies the current plan independently of the recorded binding.
// No raw runner output or environment values belong in these records.
export function validateGateEvidence(expected, evidence) {
  const plan = record(expected) ? expected : null;
  const selected = ids(plan?.selected) ? plan.selected : [];
  const mandatory = ids(plan?.mandatory) ? plan.mandatory : [];
  const suites = new Set([...selected, ...mandatory]);
  const executed = new Set();
  const reasons = new Set();
  const report = () => ({
    valid: reasons.size === 0, reasons: [...reasons], selected, mandatory,
    executed: [...executed], missing: [...suites].filter(name => !executed.has(name))
  });

  if (!validGatePlan(plan)) {
    reasons.add('invalid-policy');
    return report();
  }
  const {requiredCases:required} = plan;
  if (!only(evidence, ['schema', 'binding', 'runs']) || !only(evidence.binding, [...identity, ...gates]) ||
      evidence.schema !== 'nidarium-verify-gates/v1' || !list(evidence.runs)) {
    reasons.add('invalid-evidence');
    return report();
  }
  for (const key of identity) {
    if (evidence.binding[key] !== plan[key]) reasons.add('stale-' + key);
  }
  if (!ids(evidence.binding.selected) || !ids(evidence.binding.mandatory) ||
      !caseLists(evidence.binding.requiredCases) ||
      gates.some(key => !isDeepStrictEqual(evidence.binding[key], plan[key]))) {
    reasons.add('stale-gates');
  }

  for (const run of evidence.runs) {
    if (!only(run, ['suite', 'exit', 'complete', 'counts', 'cases'])) {
      reasons.add('invalid-evidence');
      continue;
    }
    if (!suites.has(run.suite)) {
      reasons.add('unexpected-suite');
      continue;
    }
    if (executed.has(run.suite)) reasons.add('duplicate-suite');
    executed.add(run.suite);
    checkRun(run, Object.hasOwn(required, run.suite) ? required[run.suite] : [], reasons);
  }
  if (executed.size !== suites.size) reasons.add('missing-suite');
  return report();
}

import {isDeepStrictEqual} from 'node:util';

const identity = ['base', 'tree', 'policy', 'runner', 'environment'];
const gates = ['selected', 'mandatory', 'requiredCases'];
const id = value => typeof value === 'string' && value.trim().length > 0;
const ids = values => Array.isArray(values) && new Set(values).size === values.length && values.every(id);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

const only = (value, keys) => record(value) && Object.keys(value).every(key => keys.includes(key));

function checkRun(run, required, reasons) {
  if (!only(run, ['suite', 'exit', 'complete', 'counts', 'cases'])) reasons.add('invalid-evidence');
  if (run.exit !== 0) reasons.add('process-failure');
  if (run.complete !== true) reasons.add('incomplete-output');
  if (!Array.isArray(run.cases) || !run.cases.length) {
    reasons.add('no-verdicts');
    return;
  }

  const seen = new Set();
  const totals = {tests: run.cases.length, pass: 0, fail: 0, skipped: 0, cancelled: 0};
  for (const item of run.cases) {
    if (!only(item, ['id', 'status']) || !id(item?.id)) reasons.add('invalid-case');
    if (seen.has(item?.id)) reasons.add('duplicate-case');
    seen.add(item?.id);
    switch (item?.status) {
      case 'passed': totals.pass++; break;
      case 'failed': totals.fail++; reasons.add('failed-case'); break;
      case 'skipped': totals.skipped++; reasons.add('skipped-case'); break;
      case 'cancelled': totals.cancelled++; reasons.add('cancelled-case'); break;
      default: reasons.add('invalid-case');
    }
  }
  if (required.some(name => !seen.has(name))) reasons.add('missing-case');
  if (!only(run.counts, Object.keys(totals))) reasons.add('invalid-evidence');
  for (const [key, total] of Object.entries(totals)) {
    const count = run.counts?.[key];
    if (!Number.isSafeInteger(count) || count < 0) reasons.add('incomplete-summary');
    else if (count !== total) reasons.add('contradictory-summary');
  }
}

// The caller supplies the current plan independently of the recorded binding.
// No raw runner output or environment values belong in these records.
export function validateGateEvidence(expected, evidence) {
  const selected = ids(expected?.selected) ? expected.selected : [];
  const mandatory = ids(expected?.mandatory) ? expected.mandatory : [];
  const suites = new Set([...selected, ...mandatory]);
  const executed = new Set();
  const reasons = new Set();
  const report = () => ({
    valid: reasons.size === 0, reasons: [...reasons], selected, mandatory,
    executed: [...executed], missing: [...suites].filter(name => !executed.has(name))
  });

  const required = expected?.requiredCases;
  if (!suites.size || !only(expected, [...identity, ...gates]) ||
      !ids(expected.selected) || !ids(expected.mandatory) ||
      !identity.every(key => id(expected[key])) || !record(required) ||
      !Object.entries(required).every(([suite, cases]) => suites.has(suite) && ids(cases))) {
    reasons.add('invalid-policy');
    return report();
  }
  if (!only(evidence, ['schema', 'binding', 'runs']) || !only(evidence.binding, [...identity, ...gates]) ||
      evidence.schema !== 'nidarium-verify-gates/v1' || !Array.isArray(evidence.runs)) {
    reasons.add('invalid-evidence');
    return report();
  }
  for (const key of identity) {
    if (evidence.binding?.[key] !== expected[key]) reasons.add('stale-' + key);
  }
  if (gates.some(key => !isDeepStrictEqual(evidence.binding?.[key], expected[key]))) reasons.add('stale-gates');

  for (const run of evidence.runs) {
    if (!suites.has(run?.suite)) {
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

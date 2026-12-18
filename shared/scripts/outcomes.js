// REQ-QA-003 and REQ-QA-008. Classify normalized data without running a
// command, inferring provider policy from output, or making a release decision.
function exactly(value, fields) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

const count = value => Number.isSafeInteger(value) && value >= 0;
const exitCode = value => count(value) && value <= 255;
const incomplete = reason => ({status: 'incomplete', reason});
const executionFailure = reason => ({status: 'execution-failure', reason});

function checkCapture(event) {
  if (!exactly(event, ['exit', 'end', 'complete', 'report'])) return incomplete('invalid-envelope');
  if (['cancelled', 'timeout', 'signal', 'spawn-error', 'output-limit'].includes(event.end)) {
    return executionFailure(event.end);
  }
  if (event.end !== 'exit' || !exitCode(event.exit)) return incomplete('unknown-termination');
  if (event.complete !== true) return incomplete('incomplete-output');
}

function exitList(values) {
  return Array.isArray(values) && values.length > 0 && Array.from(values).every(exitCode);
}

// Some scanners use zero for both completed states. Only the trusted host
// defines the allowed exits for each state. A partial finding list never wins.
export function scanner(policy, event) {
  if (!exactly(policy, ['clean', 'findings']) || !exitList(policy.clean) || !exitList(policy.findings)) {
    return incomplete('invalid-policy');
  }
  const problem = checkCapture(event);
  if (problem) return problem;
  if (!policy.clean.includes(event.exit) && !policy.findings.includes(event.exit)) {
    return executionFailure('unsupported-exit');
  }

  const report = event.report;
  if (!exactly(report, ['completed', 'findingCount', 'error'])) return incomplete('invalid-report');
  if (report.error === true) return executionFailure('provider-error');
  if (report.completed !== true || report.error !== false) return incomplete('unfinished-report');
  if (!count(report.findingCount)) return incomplete('invalid-report');
  const status = report.findingCount > 0 ? 'findings' : 'clean';
  if (!policy[status].includes(event.exit)) return incomplete('contradictory-exit');
  return {status, count: report.findingCount};
}

// Strict required-case policy. Runner errors describe the execution itself,
// separately from assertion failures in a completed run.
export function runner(event) {
  const problem = checkCapture(event);
  if (problem) return problem;
  const report = event.report;
  if (!exactly(report, ['total', 'passed', 'failed', 'skipped', 'errors']) ||
      !Object.values(report).every(count)) return incomplete('invalid-summary');
  if (report.errors > 0) return executionFailure('runner-error');
  if (report.passed + report.failed + report.skipped !== report.total) {
    return incomplete('contradictory-counts');
  }
  if (report.failed > 0) return {status: 'failed', reason: 'failed-verdict'};
  if (event.exit !== 0) return executionFailure('unexpected-exit');
  if (report.total === 0) return incomplete('no-verdicts');
  if (report.skipped > 0) return incomplete('skipped-verdict');
  return {status: 'passed', count: report.passed};
}

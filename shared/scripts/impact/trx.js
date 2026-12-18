import {scanReportXml} from './report-xml.js';

// REQ-QA-008. Read the VSTest TRX subset without interpreting declarations,
// external entities, or markup embedded in diagnostics as test evidence.
function readTrx(text, fragments = false) {
  const counts = {tests: 0, passed: 0, failed: 0, skipped: 0};
  const failed = [];
  const failureOutcomes = new Set(['Failed', 'Error', 'Timeout', 'Aborted', 'PassedButRunAborted', 'Disconnected', 'NotRunnable']);
  let results = 0, summaries = 0, counters, notExecuted = 0;
  let incomplete = false, runFailed = false;
  const complete = scanReportXml(text, (name, attrs, parent, depth) => {
    if (!parent && name !== 'TestRun') incomplete = true;
    if (name === 'Results' && parent === 'TestRun') {
      results++;
    } else if (name === 'UnitTestResult') {
      if (!fragments && (parent !== 'Results' || depth !== 2)) incomplete = true;
      counts.tests++;
      if (attrs.outcome === 'Passed') counts.passed++;
      else if (attrs.outcome === 'NotExecuted' || attrs.outcome === 'Inconclusive') {
        counts.skipped++;
        if (attrs.outcome === 'NotExecuted') notExecuted++;
      } else {
        counts.failed++;
        if (attrs.testName) failed.push(attrs.testName);
      }
    } else if (name === 'ResultSummary') {
      if (parent !== 'TestRun' || depth !== 1) incomplete = true;
      summaries++;
      if (failureOutcomes.has(attrs.outcome)) runFailed = true;
      else if (!['Completed', 'Passed'].includes(attrs.outcome)) incomplete = true;
    } else if (name === 'Counters') {
      if (parent !== 'ResultSummary' || counters) incomplete = true;
      counters = attrs;
    } else if (name === 'RunInfo' && failureOutcomes.has(attrs.outcome)) {
      runFailed = true;
    }
  });
  if (!complete || results > 1 || summaries > 1 || (!results && !summaries)) incomplete = true;
  if (summaries && !counters) incomplete = true;
  if (counters) {
    // VSTest can leave notExecuted at zero for a skipped xUnit case.
    // Use the actual results to reconcile executed instead.
    for (const key of ['pending', 'inProgress']) {
      if (Object.hasOwn(counters, key) && !/^0+$/.test(counters[key])) incomplete = true;
    }
    const expected = {total: counts.tests, passed: counts.passed, failed: counts.failed,
      executed: counts.tests - notExecuted};
    for (const [key, value] of Object.entries(expected)) {
      if (!/^\d+$/.test(counters[key]) || Number(counters[key]) !== value) incomplete = true;
    }
    for (const key of ['failed', 'error', 'timeout', 'aborted', 'passedButRunAborted', 'notRunnable', 'disconnected']) {
      if (!Object.hasOwn(counters, key)) continue;
      if (!/^\d+$/.test(counters[key])) incomplete = true;
      else if (Number(counters[key]) > 0) runFailed = true;
    }
  }
  return {counts, failed, incomplete, runFailed};
}

export function parseTrxReport(text) {
  const {counts, failed} = readTrx(text, true);
  return {counts, failed};
}

export function trxVerdict(text, exit) {
  const {counts, failed, incomplete, runFailed} = readTrx(text);
  let status;
  if (exit === null) status = 'incomplete';
  else if (exit !== 0 || runFailed || counts.failed) status = 'failed';
  else if (incomplete) status = 'incomplete';
  else status = counts.tests === 0 ? 'no-tests-discovered' : 'passed';
  return {counts, failed, status};
}

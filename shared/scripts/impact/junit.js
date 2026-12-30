import {scanReportXml} from './report-xml.js';

// REQ-QA-008. Count each case once. A suite declares totals for its subtree.
export function parseJUnit(text) {
  const totals = {tests: 0, failures: 0, errors: 0, skipped: 0};
  const failed = [];
  const suites = [];
  const isSuite = name => name === 'testsuites' || name === 'testsuite';
  let current, found = false, incomplete = false, failedCount = 0;
  const complete = scanReportXml(text, (name, attrs, parent) => {
    if (isSuite(name)) {
      if (parent && !isSuite(parent)) incomplete = true;
      found = true;
      suites.push({attrs, start: {...totals}, priorFailures: failedCount});
    } else if (name === 'testcase') {
      if (!isSuite(parent)) incomplete = true;
      current = {attrs};
    } else if (['failure', 'error', 'skipped'].includes(name)) {
      if (parent !== 'testcase' || !current) {
        incomplete = true;
        return;
      }
      if (current.outcome) incomplete = true;
      if (!current.outcome || current.outcome === 'skipped') current.outcome = name;
    }
  }, name => {
    if (name === 'testcase' && current) {
      totals.tests++;
      const {attrs, outcome} = current;
      if (outcome === 'skipped') totals.skipped++;
      else if (outcome) {
        failedCount++;
        totals[outcome === 'failure' ? 'failures' : 'errors']++;
        if (attrs.name) failed.push(attrs.classname ? attrs.classname + '::' + attrs.name : attrs.name);
      }
      current = undefined;
    } else if (isSuite(name)) {
      const {attrs, start, priorFailures} = suites.pop();
      let declaredFailures = 0;
      for (const key of Object.keys(totals)) {
        if (!Object.hasOwn(attrs, key)) continue;
        const value = Number(attrs[key]);
        if (!/^\d+$/.test(attrs[key]) || !Number.isSafeInteger(value)) {
          incomplete = true;
          continue;
        }
        if (value !== totals[key] - start[key]) incomplete = true;
        if (key === 'failures' || key === 'errors') declaredFailures += value;
      }
      // Preserve summary-only failures without counting a nested failure twice.
      const minimum = priorFailures + declaredFailures;
      if (Number.isSafeInteger(minimum)) failedCount = Math.max(failedCount, minimum);
      else incomplete = true;
    }
  });
  const {tests, skipped} = totals;
  const counts = {tests, passed: Math.max(0, tests - failedCount - skipped), failed: failedCount, skipped};
  return {counts, found, failed, incomplete: incomplete || !complete || !found};
}

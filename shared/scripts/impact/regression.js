import fs from 'node:fs';
import path from 'node:path';
import {ConfigError} from './errors.js';
import {normalizeRelative} from './util.js';

export const REGRESSION_SCHEMA = 'nidarium-verify-regression-cases/v1';
export const REVIEW_DAYS = 90;
const CASES_FILE = path.join('.nidarium-verify', 'regression-cases.json');
const DAY_MS = 24 * 60 * 60 * 1000;

export function reviewDates(now = new Date(), days = REVIEW_DAYS) {
  return {
    reviewed_at: now.toISOString(),
    review_after: new Date(now.getTime() + days * DAY_MS).toISOString().slice(0, 10)
  };
}

// A due case keeps running. The date is a review reminder, not an expiry that
// removes coverage from later selections.
export function reviewDue(entry, now = new Date()) {
  if (!entry.review_after) return false;
  const due = new Date(`${entry.review_after}T23:59:59.999Z`);
  return !Number.isNaN(due.getTime()) && due.getTime() <= now.getTime();
}

export function regressionCasesPath(root) {
  return path.join(root, CASES_FILE);
}

export function loadRegressionCases(root) {
  const file = regressionCasesPath(root);
  if (!fs.existsSync(file)) return {version: 1, cases: []};
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new ConfigError(`Regression cases file is not valid JSON: ${error.message}`);
  }
  if (!data || data.version !== 1 || !Array.isArray(data.cases)) {
    throw new ConfigError('Regression cases file must have version 1 and a cases list');
  }
  const seen = new Set();
  const cases = data.cases.map((entry, index) => {
    if (!entry || typeof entry.test !== 'string' || entry.test.trim() === '') {
      throw new ConfigError(`Regression cases[${index}] needs a test path`);
    }
    const test = normalizeRelative(entry.test);
    if (seen.has(test)) throw new ConfigError(`Regression case ${test} is duplicated`);
    seen.add(test);
    return {
      test,
      component: typeof entry.component === 'string' ? entry.component : null,
      reason: typeof entry.reason === 'string' ? entry.reason : null,
      recorded_at: typeof entry.recorded_at === 'string' ? entry.recorded_at : null,
      reviewed_at: typeof entry.reviewed_at === 'string' ? entry.reviewed_at : null,
      review_after: typeof entry.review_after === 'string' ? entry.review_after : null,
      evidence: entry.evidence && typeof entry.evidence === 'object'
        ? {
            path: typeof entry.evidence.path === 'string' ? entry.evidence.path : null,
            sha256: typeof entry.evidence.sha256 === 'string' ? entry.evidence.sha256 : null,
            head: typeof entry.evidence.head === 'string' ? entry.evidence.head : null,
            scope: typeof entry.evidence.scope === 'string' ? entry.evidence.scope : null,
            failed_tests: Array.isArray(entry.evidence.failed_tests)
              ? entry.evidence.failed_tests.filter((name) => typeof name === 'string')
              : []
          }
        : null
    };
  }).sort((left, right) => left.test.localeCompare(right.test, 'en'));
  return {version: 1, cases};
}

export function saveRegressionCases(root, data) {
  const file = regressionCasesPath(root);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify({version: 1, cases: data.cases}, null, 2)}\n`, 'utf8');
  return file;
}

export function addRegressionCase(root, entry) {
  const data = loadRegressionCases(root);
  const cases = data.cases.filter((existing) => existing.test !== entry.test);
  cases.push(entry);
  saveRegressionCases(root, {cases});
  return entry;
}

export function confirmRegressionCase(root, test, {days = REVIEW_DAYS, now = new Date()} = {}) {
  const data = loadRegressionCases(root);
  const entry = data.cases.find((existing) => existing.test === test);
  if (!entry) return null;
  Object.assign(entry, reviewDates(now, days));
  saveRegressionCases(root, data);
  return entry;
}

export function removeRegressionCase(root, test) {
  const data = loadRegressionCases(root);
  const cases = data.cases.filter((existing) => existing.test !== test);
  if (cases.length === data.cases.length) return false;
  saveRegressionCases(root, {cases});
  return true;
}

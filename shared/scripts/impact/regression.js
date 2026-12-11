import fs from 'node:fs';
import path from 'node:path';
import {ConfigError} from './errors.js';
import {normalizeRelative} from './util.js';

export const REGRESSION_SCHEMA = 'nidarium-verify-regression-cases/v1';
const CASES_FILE = path.join('.nidarium-verify', 'regression-cases.json');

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
      evidence: entry.evidence && typeof entry.evidence === 'object'
        ? {
            path: typeof entry.evidence.path === 'string' ? entry.evidence.path : null,
            sha256: typeof entry.evidence.sha256 === 'string' ? entry.evidence.sha256 : null,
            head: typeof entry.evidence.head === 'string' ? entry.evidence.head : null,
            scope: typeof entry.evidence.scope === 'string' ? entry.evidence.scope : null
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

export function removeRegressionCase(root, test) {
  const data = loadRegressionCases(root);
  const cases = data.cases.filter((existing) => existing.test !== test);
  if (cases.length === data.cases.length) return false;
  saveRegressionCases(root, {cases});
  return true;
}

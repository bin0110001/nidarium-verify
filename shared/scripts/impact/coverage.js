import fs from 'node:fs';
import path from 'node:path';
import {ConfigError} from './errors.js';
import {STATE_DIR} from './snapshot.js';
import {isSafeRelative, normalizeRelative, sha256Text, sortedUnique, writeJsonAtomic} from './util.js';

export const COVERAGE_SCHEMA = 'nidarium-verify-coverage-map/v1';
const COVERAGE_FILE = 'coverage-map.json';

export function coverageMapPath(root) {
  return path.join(root, STATE_DIR, COVERAGE_FILE);
}

// The map says which source files a test executed. It only ever adds tests to a
// selection, so a stale or partial map costs extra work and never hides a test
// that other rules would have chosen.
export function loadCoverageMap(root) {
  const file = coverageMapPath(root);
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8');
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new ConfigError(`Coverage map is not valid JSON: ${error.message}`);
  }
  if (!data || data.version !== 1 || !data.tests || typeof data.tests !== 'object' || Array.isArray(data.tests)) {
    throw new ConfigError('Coverage map must have version 1 and a tests object');
  }
  const tests = new Map();
  for (const [test, files] of Object.entries(data.tests)) {
    if (!isSafeRelative(test) || !Array.isArray(files) || files.some((entry) => !isSafeRelative(entry))) {
      throw new ConfigError(`Coverage map entry ${test} needs a repository-relative test and a list of repository-relative files`);
    }
    tests.set(normalizeRelative(test), new Set(files.map(normalizeRelative)));
  }
  return {tests, sha256: sha256Text(text), path: normalizeRelative(path.relative(root, file))};
}

export function testsCovering(map, file) {
  if (!map) return [];
  return [...map.tests].filter(([, files]) => files.has(file)).map(([test]) => test).sort((a, b) => a.localeCompare(b, 'en'));
}

// LCOV `SF:` records name each file a run executed; a record counts only when
// at least one of its lines ran (`DA:line,hits` with hits above zero) or, when
// it has no line data, it is listed at all.
export function parseLcov(text, root) {
  const files = [];
  let current = null;
  let executed = false;
  let hasLines = false;
  const close = () => {
    if (current && (executed || !hasLines)) files.push(current);
    current = null;
    executed = false;
    hasLines = false;
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('SF:')) {
      close();
      const name = line.slice(3);
      const relative = path.isAbsolute(name) ? path.relative(root, name) : name;
      const normalized = normalizeRelative(relative);
      current = isSafeRelative(normalized) ? normalized : null;
    } else if (line.startsWith('DA:')) {
      hasLines = true;
      const hits = Number(line.slice(3).split(',')[1]);
      if (hits > 0) executed = true;
    } else if (line === 'end_of_record') {
      close();
    }
  }
  close();
  return sortedUnique(files);
}

export function recordCoverage(root, test, files) {
  const file = coverageMapPath(root);
  let tests = {};
  if (fs.existsSync(file)) {
    const existing = loadCoverageMap(root);
    tests = Object.fromEntries([...existing.tests].map(([name, set]) => [name, [...set].sort()]));
  }
  tests[test] = sortedUnique(files);
  const sorted = Object.fromEntries(Object.entries(tests).sort(([a], [b]) => a.localeCompare(b, 'en')));
  writeJsonAtomic(file, {schema: COVERAGE_SCHEMA, version: 1, tests: sorted});
  return {path: normalizeRelative(path.relative(root, file)), test, files: tests[test]};
}

export function removeCoverage(root, test) {
  const map = loadCoverageMap(root);
  if (!map || !map.tests.has(test)) return false;
  map.tests.delete(test);
  const tests = Object.fromEntries([...map.tests].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([name, set]) => [name, [...set].sort()]));
  writeJsonAtomic(coverageMapPath(root), {schema: COVERAGE_SCHEMA, version: 1, tests});
  return true;
}

import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {ConfigError, GitError} from './errors.js';
import {globPrefix, matchesAny} from './glob.js';
import {isFixturePath, normalizeRelative, sortedUnique} from './util.js';

export function listRepositoryFiles(root) {
  let output;
  try {
    output = execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      encoding: 'utf8',
      maxBuffer: 128 * 1024 * 1024
    });
  } catch (error) {
    throw new GitError(`Cannot list repository files: ${String(error.stderr || error.message).trim()}`);
  }
  return sortedUnique(String(output)
    .split('\0')
    .filter(Boolean)
    .map(normalizeRelative)
    .filter((file) => !file.startsWith('.nidarium-verify/'))
    .filter((file) => fs.existsSync(path.join(root, file))));
}

function underPrefix(file, prefix) {
  return prefix === '' || file === prefix || file.startsWith(`${prefix}/`);
}

export function discoverProject(root, config) {
  const files = listRepositoryFiles(root);
  const fileSet = new Set(files);
  const tests = new Map();
  const components = [];
  const testOwners = new Map();

  for (const component of config.components) {
    const componentTests = files.filter((file) => matchesAny(file, component.tests));
    for (const file of componentTests) {
      const owner = testOwners.get(file);
      if (owner && owner !== component.id) {
        throw new ConfigError(`Test ${file} is claimed by both component ${owner} and ${component.id}`);
      }
      testOwners.set(file, component.id);
      tests.set(file, component.id);
    }
    components.push({
      ...component,
      sourceFiles: files.filter((file) => matchesAny(file, component.source)),
      testFiles: componentTests,
      fixtureFiles: []
    });
  }

  const testPrefixes = config.components.flatMap((component) => component.tests.map(globPrefix)).filter(Boolean);
  const sourcePrefixes = config.components.flatMap((component) => component.source.map(globPrefix)).filter(Boolean);
  const allTestPaths = new Set(tests.keys());
  const allSourcePaths = new Set(components.flatMap((component) => component.sourceFiles));

  for (const component of components) {
    const ownPrefixes = component.tests.map(globPrefix).filter(Boolean);
    const fixtures = files.filter((file) => {
      if (allTestPaths.has(file) || allSourcePaths.has(file)) return false;
      if (matchesAny(file, component.fixtures)) return true;
      if (matchesAny(file, config.fixtures)) return true;
      if (!isFixturePath(file) && !ownPrefixes.some((prefix) => underPrefix(file, prefix))) return false;
      return ownPrefixes.some((prefix) => underPrefix(file, prefix));
    });
    component.fixtureFiles = fixtures;
  }

  // Files under a test directory are fixtures or helpers even without a
  // "fixtures" segment. They may affect tests, so they are graph nodes.
  const inferredFixtures = files.filter((file) => {
    if (allTestPaths.has(file) || allSourcePaths.has(file)) return false;
    return testPrefixes.some((prefix) => prefix && underPrefix(file, prefix))
      || sourcePrefixes.some((prefix) => prefix && underPrefix(file, `${prefix}/test`));
  });
  const globalFixtures = sortedUnique([
    ...config.fixtures.flatMap((pattern) => files.filter((file) => matchesAny(file, [pattern]))),
    ...inferredFixtures
  ]);

  const sourceOwners = new Map();
  for (const component of components) {
    for (const file of component.sourceFiles) {
      if (!sourceOwners.has(file)) sourceOwners.set(file, []);
      sourceOwners.get(file).push(component.id);
    }
  }

  const fixtureOwners = new Map();
  for (const component of components) {
    for (const file of component.fixtureFiles) {
      if (!fixtureOwners.has(file)) fixtureOwners.set(file, []);
      fixtureOwners.get(file).push(component.id);
    }
  }

  return {
    files,
    fileSet,
    tests: [...tests.entries()].map(([file, component]) => ({path: file, component})).sort((left, right) => left.path.localeCompare(right.path, 'en')),
    testById: tests,
    components,
    testOwners,
    sourceOwners,
    fixtureOwners,
    fixtures: new Set(globalFixtures),
    allTestPaths,
    allSourcePaths
  };
}

export function componentTests(discovery, componentId) {
  return discovery.tests.filter((test) => test.component === componentId).map((test) => test.path);
}

export function componentForTest(discovery, file) {
  return discovery.testById.get(file) ?? null;
}

export function componentsMatchingTestGlob(discovery, file) {
  return discovery.components.filter((component) => matchesAny(file, component.tests)).map((component) => component.id);
}

export function componentsMatchingSourceGlob(discovery, file) {
  return discovery.components.filter((component) => matchesAny(file, component.source)).map((component) => component.id);
}

export function addChangedPathsToDiscovery(discovery, changes) {
  for (const change of changes) {
    discovery.fileSet.add(change.path);
    if (change.oldPath) discovery.fileSet.add(change.oldPath);
  }
}

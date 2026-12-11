import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {ConfigError, GitError} from './errors.js';
import {globPrefix, matchesAny} from './glob.js';
import {normalizeRelative, sortedUnique} from './util.js';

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
  const testById = new Map();
  const components = [];

  for (const component of config.components) {
    const testFiles = files.filter((file) => matchesAny(file, component.tests));
    for (const file of testFiles) {
      const owner = testById.get(file);
      if (owner && owner !== component.id) {
        throw new ConfigError(`Test ${file} is claimed by both component ${owner} and ${component.id}`);
      }
      testById.set(file, component.id);
    }
    components.push({
      ...component,
      sourceFiles: files.filter((file) => matchesAny(file, component.source)),
      testFiles
    });
  }

  const testPaths = new Set(testById.keys());
  const sourcePaths = new Set(components.flatMap((component) => component.sourceFiles));
  const testPrefixes = [...new Set(components.flatMap((component) => component.tests.map(globPrefix)))].filter(Boolean);
  // A file under a test directory is a fixture or helper even without a
  // "fixtures" segment. It can affect tests, so it is a graph node.
  const fixtures = new Set(files.filter((file) => {
    if (testPaths.has(file) || sourcePaths.has(file)) return false;
    if (matchesAny(file, config.fixtures)) return true;
    if (components.some((component) => matchesAny(file, component.fixtures))) return true;
    return testPrefixes.some((prefix) => underPrefix(file, prefix));
  }));

  return {
    fileSet,
    tests: [...testById.entries()]
      .map(([file, component]) => ({path: file, component}))
      .sort((left, right) => left.path.localeCompare(right.path, 'en')),
    testById,
    components,
    fixtures
  };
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

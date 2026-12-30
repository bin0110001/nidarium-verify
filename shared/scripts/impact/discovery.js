import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {ConfigError, GitError} from './errors.js';
import {globPrefix, matchesAny} from './glob.js';
import {normalizeRelative, sortedUnique, toPosix} from './util.js';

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

function referencedProjects(root, project, seen = new Set(), depth = 0) {
  if (depth > 10) return [];
  const full = path.join(root, project);
  if (seen.has(full)) return [];
  seen.add(full);
  let text;
  try {
    text = fs.readFileSync(full, 'utf8');
  } catch {
    return [];
  }
  const directory = path.dirname(full);
  const pattern = full.toLowerCase().endsWith('.sln')
    ? /Project\("[^"]*"\)\s*=\s*"[^"]*"\s*,\s*"([^"]+\.csproj)"/g
    : /<ProjectReference\b[^>]*\bInclude\s*=\s*"([^"]+)"/gi;
  const found = [];
  for (const match of text.matchAll(pattern)) {
    const resolved = path.resolve(directory, toPosix(match[1]));
    const relative = normalizeRelative(path.relative(root, resolved));
    if (relative.startsWith('..') || path.isAbsolute(relative) || !fs.existsSync(resolved)) continue;
    if (found.includes(relative)) continue;
    found.push(relative);
    if (resolved.toLowerCase().endsWith('.csproj')) found.push(...referencedProjects(root, relative, seen, depth + 1));
  }
  return found;
}

function dotnetSources(root, component, files) {
  const projects = [component.project, ...referencedProjects(root, component.project)];
  const extra = new Set(projects);
  for (const project of projects) {
    const directory = path.posix.dirname(project);
    const prefix = directory === '.' ? '' : `${directory}/`;
    for (const file of files) {
      if (!file.toLowerCase().endsWith('.cs')) continue;
      if (/(^|\/)(bin|obj)\//i.test(file)) continue;
      if (prefix && !file.startsWith(prefix)) continue;
      if (!prefix && file.includes('/')) continue;
      extra.add(file);
    }
  }
  return [...extra];
}

export function discoverProject(root, config) {
  return discoverProjectFromFiles(root, config, listRepositoryFiles(root));
}

export function discoverProjectFromFiles(root, config, inputFiles) {
  const files = sortedUnique(inputFiles
    .map(normalizeRelative)
    .filter((file) => !file.startsWith('.nidarium-verify/')));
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
    const source = component.adapter === 'dotnet' && component.project
      ? sortedUnique([...component.source, ...dotnetSources(root, component, files)])
      : component.source;
    components.push({
      ...component,
      source,
      sourceFiles: files.filter((file) => matchesAny(file, source)),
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

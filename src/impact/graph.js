import fs from 'node:fs';
import path from 'node:path';
import {globPrefix} from './glob.js';
import {isJavaScriptFile, resolveJavaScriptSpecifier, scanJavaScript} from './node-deps.js';
import {isPythonFile, parsePythonSources, resolvePythonImport, scanPythonFallback} from './python.js';
import {isFixturePath} from './util.js';
import {listFilesAt, readFileAt} from './git.js';

const MAX_FILE_BYTES = 1024 * 1024;
const BASELINE_MAX_FILES = 4000;

function addEdge(dependencies, dependents, from, to) {
  if (!to || to === from) return;
  if (!dependencies.has(from)) dependencies.set(from, new Set());
  dependencies.get(from).add(to);
  if (!dependents.has(to)) dependents.set(to, new Set());
  dependents.get(to).add(from);
}

function pythonRoots(components) {
  return [...new Set(components.flatMap((component) => [
    ...component.python_roots.map(globPrefix),
    ...component.source.map(globPrefix)
  ]).filter(Boolean))].sort((left, right) => left.localeCompare(right, 'en'));
}

function parseOneNode({root, file, pythonFiles, pythonResult, fileSet, dependencies, dependents, dynamic, unresolved, parseErrors, roots}) {
  let text;
  try {
    const full = path.join(root, file);
    const stat = fs.statSync(full);
    if (stat.size > MAX_FILE_BYTES) {
      dynamic.add(file);
      return;
    }
    text = fs.readFileSync(full, 'utf8');
  } catch {
    return;
  }
  if (isJavaScriptFile(file)) {
    const scanned = scanJavaScript(text);
    if (scanned.dynamic) dynamic.add(file);
    for (const specifier of scanned.specifiers) {
      const resolved = resolveJavaScriptSpecifier(file, specifier, fileSet);
      if (resolved.unresolved) {
        if (!unresolved.has(file)) unresolved.set(file, []);
        unresolved.get(file).push(resolved.unresolved);
      }
      addEdge(dependencies, dependents, file, resolved.target);
    }
    return;
  }
  if (isPythonFile(file)) {
    let scanned;
    if (pythonResult.available) {
      scanned = pythonResult.files[file];
      if (!scanned) {
        scanned = scanPythonFallback(text);
        dynamic.add(file);
      }
    } else {
      scanned = scanPythonFallback(text);
      dynamic.add(file);
    }
    if (scanned.syntax_error) {
      parseErrors.set(file, scanned.syntax_error);
      dynamic.add(file);
    }
    if (scanned.dynamic) dynamic.add(file);
    for (const record of scanned.imports) {
      const resolved = resolvePythonImport(file, record, fileSet, roots);
      if (resolved.unresolved) {
        if (!unresolved.has(file)) unresolved.set(file, []);
        unresolved.get(file).push(resolved.unresolved);
      }
      addEdge(dependencies, dependents, file, resolved.target);
    }
  }
}

export function buildGraph({root, discovery, config, configPython = null, env = process.env}) {
  const nodes = new Set([
    ...discovery.components.flatMap((component) => component.sourceFiles),
    ...discovery.tests.map((test) => test.path),
    ...discovery.fixtures
  ]);
  for (const component of discovery.components) for (const file of component.fixtureFiles) nodes.add(file);
  const fileSet = new Set([...discovery.fileSet, ...nodes]);
  const pythonFiles = [...nodes].filter((file) => isPythonFile(file) && fs.existsSync(path.join(root, file)));
  const pythonResult = parsePythonSources({root, files: pythonFiles, config: configPython ?? config, env});
  const dependencies = new Map();
  const dependents = new Map();
  const dynamic = new Set();
  const unresolved = new Map();
  const parseErrors = new Map();
  const roots = pythonRoots(discovery.components);
  for (const file of [...nodes].sort((left, right) => left.localeCompare(right, 'en'))) {
    parseOneNode({root, file, pythonFiles, pythonResult, fileSet, dependencies, dependents, dynamic, unresolved, parseErrors, roots});
  }
  return {
    kind: 'current',
    dependencies,
    dependents,
    dynamic,
    unresolved,
    parseErrors,
    python: {
      available: pythonResult.available,
      reason: pythonResult.reason,
      interpreter: pythonResult.interpreter?.command ?? null,
      version: pythonResult.interpreterVersion ?? pythonResult.interpreter?.version ?? null
    },
    roots,
    nodes
  };
}

export function buildBaselineGraph({root, revision, discovery, config, configPython = null, env = process.env, maxFiles = BASELINE_MAX_FILES}) {
  const treeFiles = listFilesAt(root, revision);
  const treeSet = new Set(treeFiles);
  const nodes = treeFiles.filter((file) => {
    if (!isJavaScriptFile(file) && !isPythonFile(file)) return false;
    if (discovery.allTestPaths.has(file) || discovery.allSourcePaths.has(file)) return true;
    if (discovery.fixtures.has(file)) return true;
    return isFixturePath(file);
  });
  const truncated = nodes.length > maxFiles;
  const selected = truncated ? nodes.slice(0, maxFiles) : nodes;
  let pythonResult = {available: false, files: {}, reason: 'not requested'};
  if (selected.some(isPythonFile)) {
    const sources = new Map();
    for (const file of selected.filter(isPythonFile)) {
      const content = readFileAt(root, revision, file);
      if (content) sources.set(file, content.toString('utf8'));
    }
    pythonResult = parsePythonSources({root, files: [...sources.keys()], sources, config: configPython ?? config, env});
  }
  const dependencies = new Map();
  const dependents = new Map();
  const dynamic = new Set();
  const unresolved = new Map();
  const parseErrors = new Map();
  const roots = pythonRoots(discovery.components);
  for (const file of selected) {
    if (isJavaScriptFile(file)) {
      const content = readFileAt(root, revision, file);
      if (!content) continue;
      const scanned = scanJavaScript(content.toString('utf8'));
      if (scanned.dynamic) dynamic.add(file);
      for (const specifier of scanned.specifiers) {
        const resolved = resolveJavaScriptSpecifier(file, specifier, treeSet);
        if (resolved.unresolved) {
          if (!unresolved.has(file)) unresolved.set(file, []);
          unresolved.get(file).push(resolved.unresolved);
        }
        addEdge(dependencies, dependents, file, resolved.target);
      }
    } else {
      const scanned = pythonResult.available ? pythonResult.files[file] : null;
      if (!scanned) {
        dynamic.add(file);
        continue;
      }
      if (scanned.syntax_error) parseErrors.set(file, scanned.syntax_error);
      if (scanned.dynamic) dynamic.add(file);
      for (const record of scanned.imports) {
        const resolved = resolvePythonImport(file, record, treeSet, roots);
        addEdge(dependencies, dependents, file, resolved.target);
      }
    }
  }
  return {
    kind: 'baseline',
    revision,
    files: treeSet,
    dependencies,
    dependents,
    dynamic,
    unresolved,
    parseErrors,
    truncated,
    python: {
      available: pythonResult.available,
      reason: pythonResult.reason,
      interpreter: pythonResult.interpreter?.command ?? null
    },
    nodes: new Set(selected)
  };
}

export function dependentsOf(graph, file, baseline = null, oldPath = null) {
  const result = new Set();
  for (const dependent of graph.dependents.get(file) ?? []) result.add(dependent);
  if (baseline) {
    for (const pathToCheck of [file, oldPath].filter(Boolean)) {
      for (const dependent of baseline.dependents.get(pathToCheck) ?? []) result.add(dependent);
    }
  }
  return result;
}

export function dependenciesOf(graph, file) {
  return new Set(graph.dependencies.get(file) ?? []);
}

export function reverseClosure(graph, startFiles, {baseline = null, oldPaths = new Map(), maxNodes = 10000} = {}) {
  const visited = new Set();
  const queue = [...startFiles].map((file) => ({file, chain: [file], distance: 0}));
  const found = new Map();
  while (queue.length > 0) {
    const current = queue.shift();
    if (visited.has(current.file) || visited.size >= maxNodes) continue;
    visited.add(current.file);
    for (const dependent of dependentsOf(graph, current.file, baseline, oldPaths.get(current.file))) {
      if (visited.has(dependent)) continue;
      const chain = [...current.chain, dependent];
      queue.push({file: dependent, chain, distance: current.distance + 1});
      if (!found.has(dependent)) found.set(dependent, {distance: current.distance + 1, chain});
    }
  }
  return found;
}


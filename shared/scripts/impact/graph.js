import fs from 'node:fs';
import path from 'node:path';
import {globPrefix} from './glob.js';
import {csharpDependencies, isCSharpFile} from './csharp-deps.js';
import {isJavaScriptFile, resolveJavaScriptSpecifier, scanJavaScript} from './node-deps.js';
import {isPythonFile, parsePythonSources, resolvePythonImport, scanPythonFallback} from './python.js';
import {isRustFile, rustDependencies} from './rust-deps.js';
import {gdscriptDependencies, isGdscriptFile} from './gdscript-deps.js';

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_CLOSURE_NODES = 10000;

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

function parseFile({root, file, pythonResult, fileSet, edges, dynamic, unresolved, unresolvedEdges, roots}) {
  let text;
  try {
    if (fs.statSync(path.join(root, file)).size > MAX_FILE_BYTES) {
      dynamic.add(file);
      return;
    }
    text = fs.readFileSync(path.join(root, file), 'utf8');
  } catch {
    return;
  }
  if (isJavaScriptFile(file)) {
    const scanned = scanJavaScript(text);
    if (scanned.dynamic) dynamic.add(file);
    for (const specifier of scanned.specifiers) {
      const resolved = resolveJavaScriptSpecifier(file, specifier, fileSet);
      if (resolved.unresolved) {
        unresolved.add(file);
        unresolvedEdges.push({from: file, specifier});
      }
      addEdge(edges.dependencies, edges.dependents, file, resolved.target);
    }
    return;
  }
  if (!isPythonFile(file)) return;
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
  if (scanned.syntax_error) dynamic.add(file);
  if (scanned.dynamic) dynamic.add(file);
  for (const record of scanned.imports) {
    addEdge(edges.dependencies, edges.dependents, file, resolvePythonImport(file, record, fileSet, roots));
  }
}

export function buildGraph({root, toolRoot = root, discovery, config, env = process.env}) {
  const nodes = new Set([
    ...discovery.components.flatMap((component) => component.sourceFiles),
    ...discovery.tests.map((test) => test.path),
    ...discovery.fixtures
  ]);
  const fileSet = new Set([...discovery.fileSet, ...nodes]);
  const pythonFiles = [...nodes].filter((file) => isPythonFile(file) && fs.existsSync(path.join(root, file)));
  const pythonResult = parsePythonSources({root, toolRoot, files: pythonFiles, config, env});
  const edges = {dependencies: new Map(), dependents: new Map()};
  const dynamic = new Set();
  const unresolved = new Set();
  const unresolvedEdges = [];
  const roots = pythonRoots(discovery.components);
  for (const file of [...nodes].sort((left, right) => left.localeCompare(right, 'en'))) {
    parseFile({root, file, pythonResult, fileSet, edges, dynamic, unresolved, unresolvedEdges, roots});
  }
  const csharpEntries = [];
  for (const file of nodes) {
    if (!isCSharpFile(file)) continue;
    try {
      if (fs.statSync(path.join(root, file)).size > MAX_FILE_BYTES) continue;
      csharpEntries.push({file, text: fs.readFileSync(path.join(root, file), 'utf8')});
    } catch {
      continue;
    }
  }
  for (const [from, targets] of csharpDependencies(csharpEntries)) {
    for (const target of targets) addEdge(edges.dependencies, edges.dependents, from, target);
  }
  const rustEntries = [];
  for (const file of nodes) {
    if (!isRustFile(file)) continue;
    try {
      if (fs.statSync(path.join(root, file)).size > MAX_FILE_BYTES) continue;
      rustEntries.push({file, text: fs.readFileSync(path.join(root, file), 'utf8')});
    } catch {
      continue;
    }
  }
  const rustRoots = [];
  const rustCrates = [];
  for (const component of config.components) {
    if (component.adapter !== 'cargo' || !component.project) continue;
    const projectDirectory = path.posix.dirname(component.project);
    const directory = projectDirectory === '.' ? 'src' : `${projectDirectory}/src`;
    if (!rustRoots.includes(directory)) rustRoots.push(directory);
    let name = null;
    try {
      const manifest = fs.readFileSync(path.join(root, component.project), 'utf8');
      name = /^[ \t]*name[ \t]*=[ \t]*"([^"]+)"/m.exec(manifest)?.[1] ?? null;
    } catch {
      name = null;
    }
    if (name && !rustCrates.some((entry) => entry.name === name)) rustCrates.push({name, dir: directory});
  }
  for (const [from, targets] of rustDependencies({entries: rustEntries, fileSet, roots: rustRoots, crates: rustCrates})) {
    for (const target of targets) addEdge(edges.dependencies, edges.dependents, from, target);
  }
  const gdscriptEntries = [];
  for (const file of nodes) {
    if (!isGdscriptFile(file)) continue;
    try {
      if (fs.statSync(path.join(root, file)).size > MAX_FILE_BYTES) continue;
      gdscriptEntries.push({file, text: fs.readFileSync(path.join(root, file), 'utf8')});
    } catch {
      continue;
    }
  }
  const godotRoots = [];
  for (const component of config.components) {
    if (component.adapter !== 'godot' || !component.project) continue;
    const projectDirectory = path.posix.dirname(component.project);
    const directory = projectDirectory === '.' ? '' : projectDirectory;
    if (!godotRoots.includes(directory)) godotRoots.push(directory);
  }
  for (const [from, targets] of gdscriptDependencies({entries: gdscriptEntries, fileSet, roots: godotRoots})) {
    for (const target of targets) addEdge(edges.dependencies, edges.dependents, from, target);
  }
  return {
    dependencies: edges.dependencies,
    dependents: edges.dependents,
    dynamic,
    unresolved,
    unresolvedEdges,
    python: {
      available: pythonResult.available,
      reason: pythonResult.reason,
      interpreter: pythonResult.interpreter?.command ?? null,
      version: pythonResult.interpreterVersion ?? pythonResult.interpreter?.version ?? null
    },
    nodes
  };
}

export function dependentsOf(graph, file) {
  return new Set(graph.dependents.get(file) ?? []);
}

// Reverse breadth-first closure. The map value is the distance from the start
// files, so a direct dependent and a transitive dependent stay distinguishable.
export function reverseClosure(graph, startFiles, {maxNodes = MAX_CLOSURE_NODES} = {}) {
  const visited = new Set();
  const queue = [...startFiles].map((file) => ({file, distance: 0}));
  const found = new Map();
  while (queue.length > 0) {
    const current = queue.shift();
    if (visited.has(current.file) || visited.size >= maxNodes) continue;
    visited.add(current.file);
    const distance = current.distance + 1;
    for (const dependent of dependentsOf(graph, current.file)) {
      if (visited.has(dependent)) continue;
      queue.push({file: dependent, distance});
      if (!found.has(dependent)) found.set(dependent, distance);
    }
  }
  return found;
}

import fs from 'node:fs';
import path from 'node:path';
import {ConfigError} from './errors.js';
import {STATE_DIR} from './snapshot.js';
import {isSafeRelative, normalizeRelative, sha256Text, writeJsonAtomic} from './util.js';

export const GRAPHIFY_SCHEMA = 'nidarium-verify-graphify-edges/v1';
const GRAPHIFY_FILE = 'graphify-edges.json';
const MAX_DISTANCE = 4;

export function graphifyEdgesPath(root) {
  return path.join(root, STATE_DIR, GRAPHIFY_FILE);
}

// Edges are recommendations (REQ-GRAPH-027): they add tests to a selection and
// never remove one, never count as a discovered dependent and never silence a
// fallback. `from` depends on `to`.
export function loadGraphifyEdges(root) {
  const file = graphifyEdgesPath(root);
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8');
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new ConfigError(`Graphify edge file is not valid JSON: ${error.message}`);
  }
  if (!data || data.version !== 1 || !Array.isArray(data.edges)) {
    throw new ConfigError('Graphify edge file must have version 1 and an edges list');
  }
  const dependents = new Map();
  for (const [index, edge] of data.edges.entries()) {
    if (!edge || !isSafeRelative(edge.from) || !isSafeRelative(edge.to)) {
      throw new ConfigError(`Graphify edges[${index}] needs repository-relative from and to paths`);
    }
    const to = normalizeRelative(edge.to);
    if (!dependents.has(to)) dependents.set(to, new Set());
    dependents.get(to).add(normalizeRelative(edge.from));
  }
  return {dependents, edges: data.edges.length, sha256: sha256Text(text), path: normalizeRelative(path.relative(root, file))};
}

// Files that depend on `file`, nearest first, to a bounded distance.
export function graphifyDependents(graph, files) {
  const result = new Map();
  if (!graph) return result;
  let frontier = new Set(files);
  for (let distance = 1; distance <= MAX_DISTANCE && frontier.size > 0; distance += 1) {
    const next = new Set();
    for (const file of frontier) {
      for (const dependent of graph.dependents.get(file) ?? []) {
        if (result.has(dependent) || files.includes(dependent)) continue;
        result.set(dependent, distance);
        next.add(dependent);
      }
    }
    frontier = next;
  }
  return result;
}

// Accepts an edge list ({edges:[{from,to}]}) or a node-link graph
// ({nodes:[{id,source_file}], links:[{source,target}]}) and keeps only edges
// between two distinct repository files.
export function convertGraph(data, root) {
  const toRelative = (value) => {
    if (typeof value !== 'string' || value === '') return null;
    const relative = normalizeRelative(path.isAbsolute(value) ? path.relative(root, value) : value);
    return isSafeRelative(relative) ? relative : null;
  };
  const pairs = [];
  if (data && Array.isArray(data.edges)) {
    for (const edge of data.edges) pairs.push([toRelative(edge?.from), toRelative(edge?.to)]);
  } else if (data && Array.isArray(data.nodes) && (Array.isArray(data.links) || Array.isArray(data.edges))) {
    const files = new Map(data.nodes.map((node) => [node.id, toRelative(node.source_file ?? node.file ?? node.path)]));
    for (const link of data.links ?? []) pairs.push([files.get(link.source) ?? null, files.get(link.target) ?? null]);
  } else {
    throw new ConfigError('The graph must have edges [{from, to}] or nodes with links');
  }
  const seen = new Set();
  const edges = [];
  for (const [from, to] of pairs) {
    if (!from || !to || from === to || seen.has(`${from}\0${to}`)) continue;
    seen.add(`${from}\0${to}`);
    edges.push({from, to});
  }
  edges.sort((a, b) => `${a.from}\0${a.to}`.localeCompare(`${b.from}\0${b.to}`, 'en'));
  return edges;
}

export function importGraphify(root, graphFile) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(graphFile, 'utf8'));
  } catch (error) {
    throw new ConfigError(`Graph file cannot be read as JSON: ${error.message}`);
  }
  const edges = convertGraph(data, root);
  if (edges.length === 0) throw new ConfigError('The graph yields no edge between two repository files');
  const file = graphifyEdgesPath(root);
  writeJsonAtomic(file, {schema: GRAPHIFY_SCHEMA, version: 1, edges});
  return {path: normalizeRelative(path.relative(root, file)), edges: edges.length};
}

export function removeGraphify(root) {
  const file = graphifyEdgesPath(root);
  if (!fs.existsSync(file)) return false;
  fs.rmSync(file);
  return true;
}

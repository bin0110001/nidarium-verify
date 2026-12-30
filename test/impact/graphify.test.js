import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {makeRepo, nodeConfig, passingTest} from './helpers.js';
import {convertGraph} from '../../shared/scripts/impact/graphify.js';

function files() {
  return {
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': 'export const value = 2;\n',
    'src/dynamic.js': 'export const loaded = (name) => import(name);\n',
    'tests/util.test.js': passingTest('util'),
    'tests/dyn.test.js': "import test from 'node:test';\ntest('dyn', () => {});\n"
  };
}

function plan(repo) {
  const result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function writeEdges(repo, edges) {
  const dir = path.join(repo.root, '.nidarium-verify');
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'graphify-edges.json'), JSON.stringify({version: 1, edges}));
}

test('A Graphify edge recommends a dependent test, transitively', (t) => {
  const repo = makeRepo(t, files());
  repo.write({'src/dynamic.js': 'export const loaded = (name) => import(name); // edit\n'});
  writeEdges(repo, [{from: 'src/helper.js', to: 'src/dynamic.js'}, {from: 'tests/dyn.test.js', to: 'src/helper.js'}]);
  const result = plan(repo);
  const entry = result.selection.tests.find((candidate) => candidate.path === 'tests/dyn.test.js');
  assert.ok(entry.reasons.some((reason) => reason.rule === 'graphify-recommendation' && /distance 2/.test(reason.detail)));
  assert.equal(result.graphify.edges, 2);
});

test('Graphify edges never replace a fallback or remove a test', (t) => {
  const repo = makeRepo(t, files());
  repo.write({'src/dynamic.js': 'export const loaded = (name) => import(name); // edit\n'});
  const baseline = plan(repo);
  writeEdges(repo, [{from: 'tests/dyn.test.js', to: 'src/dynamic.js'}]);
  const withEdges = plan(repo);
  assert.deepEqual(withEdges.selection.fallbacks, baseline.selection.fallbacks);
  for (const entry of baseline.selection.tests) assert.ok(withEdges.selection.tests.some((c) => c.path === entry.path));
});

test('graphify import converts a node-link graph and show reports it', (t) => {
  const repo = makeRepo(t, files());
  repo.write({'graph.json': JSON.stringify({
    nodes: [{id: 'a', source_file: 'tests/dyn.test.js'}, {id: 'b', source_file: 'src/dynamic.js'}, {id: 'c', source_file: 'src/dynamic.js'}],
    links: [{source: 'a', target: 'b'}, {source: 'b', target: 'c'}]
  })});
  const imported = JSON.parse(repo.run(['graphify', 'import', '--graph', 'graph.json', '--format', 'json']).stdout);
  assert.equal(imported.edges, 1);
  assert.equal(JSON.parse(repo.run(['graphify', 'show', '--format', 'json']).stdout).edges, 1);
  assert.equal(repo.run(['graphify', 'remove']).status, 0);
  assert.equal(repo.run(['graphify', 'remove']).status, 4);
});

test('graphify import and a bad edge file are refused', (t) => {
  const repo = makeRepo(t, files());
  repo.write({'empty.json': '{"edges": []}'});
  assert.equal(repo.run(['graphify', 'import', '--graph', 'empty.json']).status, 4);
  assert.equal(repo.run(['graphify', 'import']).status, 4);
  writeEdges(repo, [{from: '../x.js', to: 'src/util.js'}]);
  assert.equal(repo.run(['plan', '--format', 'json']).status, 4);
});

test('convertGraph drops self edges, duplicates and paths outside the repository', () => {
  const edges = convertGraph({edges: [{from: 'a.js', to: 'a.js'}, {from: 'a.js', to: 'b.js'}, {from: 'a.js', to: 'b.js'}, {from: '../c.js', to: 'b.js'}]}, '/repo');
  assert.deepEqual(edges, [{from: 'a.js', to: 'b.js'}]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {makeRepo, nodeConfig} from './helpers.js';
import {buildImpactRepresentation} from '../../shared/scripts/impact/representation.js';

test('plan exposes a deterministic versioned impact representation', (t) => {
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': 'export const value = 1;\nexport const extra = 1;\n',
    'src/a.js': "import {value} from './util.js';\nexport const a = value;\n",
    'src/alias.js': "import {config} from '@/config.js';\nexport const alias = config;\n",
    'tests/a.test.js': "import test from 'node:test';\nimport {a} from '../src/a.js';\ntest('a', () => {});\n"
  });
  repo.write({'src/util.js': 'export const value = 1;\nexport const extra = 2;\n'});
  let result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.impact.schema, 'nidarium-verify-impact/v1');
  assert.deepEqual(plan.impact.changed_paths, plan.changes);
  assert.deepEqual(plan.impact.changed_paths[0].ranges, [{start: 2, end: 2}]);
  assert.deepEqual(plan.impact.affected_components, ['app']);
  assert.deepEqual(plan.impact.affected_dependencies, [
    {path: 'src/a.js', distance: 1},
    {path: 'tests/a.test.js', distance: 2}
  ]);
  assert.deepEqual(plan.impact.unresolved_edges, [{from: 'src/alias.js', specifier: '@/config.js'}]);
  assert.deepEqual(plan.impact.fallback_reasons, []);
  assert.equal(plan.impact.graph_provenance.nodes, 4);
  assert.equal(plan.impact.graph_provenance.scanners.node, 'lexical');
  assert.equal(plan.impact.graph_provenance.python.available, plan.graph.python.available);

  result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(JSON.stringify(JSON.parse(result.stdout).impact), JSON.stringify(plan.impact));
});

test('impact fallback reasons come from impact inputs, not test selection', () => {
  const graph = {
    dependencies: new Map(),
    dependents: new Map(),
    dynamic: new Set(['src/util.js']),
    unresolved: new Set(),
    unresolvedEdges: [],
    nodes: new Set(['src/util.js']),
    python: {available: false}
  };
  const discovery = {
    components: [{id: 'app', adapter: 'node', source: ['src/**'], tests: ['tests/*.test.js']}],
    fixtures: new Set()
  };
  const impact = buildImpactRepresentation({
    changes: [{status: 'M', path: 'src/util.js'}],
    graph,
    discovery,
    config: {mappings: []}
  });
  assert.deepEqual(impact.fallback_reasons, [{
    rule: 'fallback-unknown-dependency',
    path: 'src/util.js',
    component: 'app',
    detail: 'src/util.js has dynamic or unresolved dependencies'
  }]);
});

test('plan impact reports build-config and unmapped fallbacks', (t) => {
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'package.json': '{"name":"fixture"}\n',
    'src/util.js': 'export const value = 1;\n',
    'tests/util.test.js': "import test from 'node:test';\ntest('util', () => {});\n"
  });
  repo.write({'package.json': '{"name":"changed"}\n', 'scripts/tool.txt': 'unknown\n'});
  const result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const plan = JSON.parse(result.stdout);
  assert.deepEqual(plan.impact.fallback_reasons, [
    {rule: 'fallback-build-config', path: 'package.json', component: null, detail: 'package.json is a build or dependency configuration file'},
    {rule: 'fallback-unknown-impact', path: 'scripts/tool.txt', component: null, detail: 'scripts/tool.txt is not mapped to a component'}
  ]);
});

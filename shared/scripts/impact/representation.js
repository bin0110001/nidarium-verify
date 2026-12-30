import {reverseClosure} from './graph.js';
import {matchesAny} from './glob.js';
import {componentsMatchingSourceGlob, componentsMatchingTestGlob} from './discovery.js';
import {
  isBuildConfigPath,
  isDocumentationPath,
  isExecutableSourcePath,
  isFixturePath
} from './util.js';

export const IMPACT_SCHEMA = 'nidarium-verify-impact/v1';

function comparePaths(left, right) {
  return left.path.localeCompare(right.path, 'en');
}

function compareText(left, right) {
  return left.localeCompare(right, 'en');
}

function impactFallbackReasons({changes, graph, discovery, config}) {
  const reasons = [];
  const seen = new Set();
  const add = (rule, path, component, detail) => {
    const entry = {rule, path, component: component ?? null, detail};
    const key = `${rule}\0${path}\0${entry.component ?? ''}\0${detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    reasons.push(entry);
  };
  const mappings = config?.mappings ?? [];
  for (const change of [...changes].sort(comparePaths)) {
    const file = change.path;
    const oldPath = change.oldPath ?? change.old_path ?? null;
    const paths = [file, oldPath].filter(Boolean);
    const owners = discovery
      ? [...new Set(paths.flatMap((entry) => componentsMatchingSourceGlob(discovery, entry)))]
      : [];
    const testOwners = discovery
      ? [...new Set(paths.flatMap((entry) => componentsMatchingTestGlob(discovery, entry)))]
      : [];
    const isTest = discovery ? componentsMatchingTestGlob(discovery, file).length > 0 : false;
    const fixture = (discovery?.fixtures.has(file) ?? false) || isFixturePath(file);
    const documentation = isDocumentationPath(file) && !isExecutableSourcePath(file);
    const mapped = mappings.some((mapping) => paths.some((entry) => matchesAny(entry, mapping.changed)));
    const uncertain = paths.some((entry) => graph.dynamic?.has(entry) || graph.unresolved?.has(entry));
    if (uncertain && (owners.length > 0 || testOwners.length > 0)) {
      for (const component of [...new Set([...owners, ...testOwners])]) {
        add('fallback-unknown-dependency', file, component, `${file} has dynamic or unresolved dependencies`);
      }
      continue;
    }
    if (change.status === 'D' || change.status === 'R') {
      for (const component of owners) {
        add('fallback-deleted-source', file, component, `${oldPath ?? file} was deleted or renamed`);
      }
      if (change.status === 'D' || !isTest) {
        for (const component of testOwners) {
          add('fallback-deleted-test', file, component, `${oldPath ?? file} was deleted or renamed`);
        }
      }
      continue;
    }
    if (isTest) continue;
    if (owners.length > 0 && !mapped && reverseClosure(graph, paths).size === 0) {
      for (const component of owners) {
        add('fallback-no-dependents', file, component, `${file} has no graph dependents`);
      }
    }
    if (fixture && !mapped && reverseClosure(graph, [file]).size === 0) {
      add('fallback-shared-fixture', file, null, `${file} is a shared fixture with no graph dependents`);
    }
    if (owners.length === 0 && !fixture && !documentation && !mapped) {
      if (isBuildConfigPath(file)) {
        add('fallback-build-config', file, null, `${file} is a build or dependency configuration file`);
      } else {
        add('fallback-unknown-impact', file, null, `${file} is not mapped to a component`);
      }
    }
  }
  return reasons.sort((left, right) =>
    compareText(left.path, right.path) ||
    compareText(left.rule, right.rule) ||
    compareText(left.component ?? '', right.component ?? '') ||
    compareText(left.detail, right.detail));
}

export function buildImpactRepresentation({changes, graph, discovery = null, config = null}) {
  const changedPaths = [...changes]
    .sort(comparePaths)
    .map((change) => ({
      status: change.status,
      path: change.path,
      old_path: change.oldPath ?? change.old_path ?? null,
      ...(change.ranges?.length ? {ranges: change.ranges} : {})
    }));

  const startFiles = [...new Set(changes.flatMap((change) => [change.path, change.oldPath ?? change.old_path].filter(Boolean)))];
  const affectedDependencies = [...reverseClosure(graph, startFiles)]
    .map(([path, distance]) => ({path, distance}))
    .sort(comparePaths);

  const related = [...new Set([...startFiles, ...affectedDependencies.map((entry) => entry.path)])];
  const affectedComponents = discovery
    ? discovery.components
      .filter((component) => related.some((file) => matchesAny(file, component.source) || matchesAny(file, component.tests)))
      .map((component) => component.id)
      .sort(compareText)
    : [];

  const unresolvedEdges = [...(graph.unresolvedEdges ?? [])]
    .map((edge) => ({from: edge.from, specifier: edge.specifier}))
    .sort((left, right) => compareText(left.from, right.from) || compareText(left.specifier, right.specifier));

  return {
    schema: IMPACT_SCHEMA,
    changed_paths: changedPaths,
    affected_components: affectedComponents,
    affected_dependencies: affectedDependencies,
    unresolved_edges: unresolvedEdges,
    fallback_reasons: impactFallbackReasons({changes, graph, discovery, config}),
    graph_provenance: {
      scanners: {
        node: 'lexical',
        python: graph.python?.available ? 'ast' : 'fallback',
        csharp: 'lexical',
        rust: 'lexical',
        gdscript: 'lexical'
      },
      nodes: graph.nodes?.size ?? 0,
      python: {
        available: Boolean(graph.python?.available),
        interpreter: graph.python?.interpreter ?? null,
        version: graph.python?.version ?? null
      }
    }
  };
}

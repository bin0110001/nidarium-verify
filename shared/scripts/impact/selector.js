import path from 'node:path';
import {ConfigError} from './errors.js';
import {componentsMatchingSourceGlob, componentsMatchingTestGlob} from './discovery.js';
import {matchesAny} from './glob.js';
import {testsCovering} from './coverage.js';
import {graphifyDependents} from './graphify.js';
import {dependentsOf, reverseClosure} from './graph.js';
import {reviewDue} from './regression.js';
import {
  isBuildConfigPath,
  isDocumentationPath,
  isExecutableSourcePath,
  isFixturePath
} from './util.js';

const RULE_ORDER = [
  'changed-test',
  'regression-case',
  'explicit-mapping',
  'coverage-map',
  'graphify-recommendation',
  'direct-dependency',
  'naming-convention',
  'transitive-dependency',
  'mandatory-smoke',
  'component-trigger',
  'fallback-deleted-test',
  'fallback-deleted-source',
  'fallback-no-dependents',
  'fallback-shared-fixture',
  'fallback-unknown-dependency',
  'fallback-unknown-impact',
  'fallback-build-config',
  'full-suite-trigger',
  'full-mode',
  'smoke-mode'
];

function reasonKey(reason) {
  return `${reason.rule}\0${reason.detail}`;
}

class Selection {
  constructor(discovery) {
    this.discovery = discovery;
    this.tests = new Map();
    this.fallbacks = [];
    this.notes = [];
    this.fallbackKeys = new Set();
    this.noteKeys = new Set();
  }

  add(testPath, rule, detail) {
    const component = this.discovery.testById.get(testPath);
    if (!component) return false;
    const reason = {rule, detail};
    const existing = this.tests.get(testPath);
    if (!existing) {
      this.tests.set(testPath, {path: testPath, component, reasons: [reason]});
      return true;
    }
    if (!existing.reasons.some((entry) => reasonKey(entry) === reasonKey(reason))) existing.reasons.push(reason);
    return true;
  }

  note(message) {
    if (this.noteKeys.has(message)) return;
    this.noteKeys.add(message);
    this.notes.push(message);
  }

  fallback(componentId, rule, detail) {
    const component = componentId ? this.discovery.components.find((entry) => entry.id === componentId) : null;
    const tests = component ? [...component.testFiles] : this.discovery.tests.map((test) => test.path);
    if (tests.length === 0) this.note(`Fallback ${rule} found no tests for ${componentId ?? 'the repository'}`);
    for (const test of tests) this.add(test, rule, detail);
    const key = `${rule}\0${componentId ?? '*'}\0${detail}`;
    if (this.fallbackKeys.has(key)) return;
    this.fallbackKeys.add(key);
    this.fallbacks.push({rule, component: componentId ?? null, detail, tests: tests.length});
  }

  addComponentTests(componentId, rule, detail) {
    const component = this.discovery.components.find((entry) => entry.id === componentId);
    if (!component) return;
    for (const test of component.testFiles) this.add(test, rule, detail);
  }

  finish(extra = {}) {
    const tests = [...this.tests.values()]
      .map((entry) => ({
        ...entry,
        reasons: [...entry.reasons].sort((left, right) => {
          const order = RULE_ORDER.indexOf(left.rule) - RULE_ORDER.indexOf(right.rule);
          return order !== 0 ? order : left.detail.localeCompare(right.detail, 'en');
        })
      }))
      .sort((left, right) => left.path.localeCompare(right.path, 'en'));
    const fallbacks = [...this.fallbacks]
      .sort((left, right) => `${left.rule}\0${left.component ?? ''}`.localeCompare(`${right.rule}\0${right.component ?? ''}`, 'en'));
    const total = this.discovery.tests.length;
    return {
      mode: extra.mode ?? 'affected',
      full_suite: Boolean(extra.fullSuite),
      tests,
      selected_count: tests.length,
      total_count: total,
      excluded_count: total - tests.length,
      fallbacks,
      notes: [...this.notes].sort((left, right) => left.localeCompare(right, 'en')),
      ...extra
    };
  }
}

function namingCandidates(file, component, discovery) {
  const directory = path.posix.dirname(file);
  const base = path.posix.basename(file).replace(/\.[^.]+$/, '');
  const candidates = new Set();
  const stems = [base, base.replace(/^(test_|test-)/, '')];
  for (const stem of stems) {
    for (const suffix of ['.test.js', '.test.mjs', '.test.cjs', '.test.ts', '.test.tsx', '.spec.js', '.spec.ts', '.spec.tsx']) {
      candidates.add(`${directory}/${stem}${suffix}`);
      candidates.add(`${directory}/__tests__/${stem}${suffix}`);
      candidates.add(`test/${stem}${suffix}`);
      candidates.add(`tests/${stem}${suffix}`);
    }
    candidates.add(`${directory}/test_${stem}.py`);
    candidates.add(`${directory}/${stem}_test.py`);
    candidates.add(`tests/test_${stem}.py`);
    candidates.add(`tests/${stem}_test.py`);
    candidates.add(`test/test_${stem}.py`);
    candidates.add(`test/${stem}_test.py`);
  }
  return [...candidates].filter((candidate) => discovery.testById.get(candidate) === component.id);
}

function fixtureOwners(file, discovery) {
  const directory = path.posix.dirname(file);
  return discovery.components
    .filter((component) => component.testFiles.some((test) => test.startsWith(`${directory}/`)))
    .map((component) => component.id);
}

function coveredByMapping(file, config) {
  return config.mappings.filter((mapping) => matchesAny(file, mapping.changed));
}

function validateTargets(config, discovery) {
  const tests = [...discovery.testById.keys()];
  for (const [index, mapping] of config.mappings.entries()) {
    for (const pattern of mapping.include) {
      if (!tests.some((test) => matchesAny(test, [pattern]))) {
        throw new ConfigError(`mappings[${index}].include pattern "${pattern}" matches no discovered test`);
      }
    }
  }
  for (const pattern of config.selection.mandatory_smoke) {
    if (!tests.some((test) => matchesAny(test, [pattern]))) {
      throw new ConfigError(`selection.mandatory_smoke pattern "${pattern}" matches no discovered test`);
    }
  }
}

export function selectTests({config, discovery, graph, changes, mode = 'affected', regressionCases = [], coverageMap = null, graphifyEdges = null, now = new Date()}) {
  validateTargets(config, discovery);
  const selection = new Selection(discovery);
  const allTests = () => discovery.tests.map((test) => test.path);
  const addRegressionCases = () => {
    for (const entry of regressionCases) {
      if (!discovery.testById.has(entry.test)) {
        // A deleted test must not stop every plan. Keep the case, note it and
        // let the operator remove it or restore the test.
        selection.note(`Regression case ${entry.test} is not a discovered test; the case was kept and not selected`);
        continue;
      }
      selection.add(entry.test, 'regression-case', entry.reason ?? 'recorded full-suite regression case');
      if (reviewDue(entry, now)) {
        selection.note(`Regression case ${entry.test} is due for review (review after ${entry.review_after})`);
      }
    }
  };

  if (mode === 'full') {
    for (const test of allTests()) selection.add(test, 'full-mode', 'explicit full-suite override');
    return selection.finish({mode, fullSuite: true});
  }

  if (mode === 'smoke') {
    const patterns = [
      ...config.selection.mandatory_smoke,
      ...discovery.components.flatMap((component) => component.smoke)
    ];
    if (patterns.length === 0) throw new ConfigError('Smoke mode requires selection.mandatory_smoke or a component smoke pattern');
    for (const test of allTests()) {
      if (matchesAny(test, patterns)) selection.add(test, 'smoke-mode', 'configured smoke selection');
    }
    addRegressionCases();
    return selection.finish({mode, fullSuite: false});
  }

  if (!Array.isArray(changes)) throw new ConfigError('Affected selection needs a change list');

  const fullTriggers = [];
  for (const change of changes) {
    for (const pattern of config.full_suite_triggers) {
      if (matchesAny(change.path, [pattern]) || (change.oldPath && matchesAny(change.oldPath, [pattern]))) {
        fullTriggers.push({path: change.path, pattern});
      }
    }
  }
  if (fullTriggers.length > 0) {
    for (const test of allTests()) {
      selection.add(test, 'full-suite-trigger', fullTriggers.map((entry) => `${entry.path} matches ${entry.pattern}`).join('; '));
    }
    return selection.finish({
      mode,
      fullSuite: true,
      triggers: fullTriggers.sort((left, right) => left.path.localeCompare(right.path, 'en'))
    });
  }

  for (const change of [...changes].sort((left, right) => left.path.localeCompare(right.path, 'en'))) {
    const file = change.path;
    const oldPath = change.oldPath ?? null;
    const sourceOwners = componentsMatchingSourceGlob(discovery, file);
    const oldSourceOwners = oldPath ? componentsMatchingSourceGlob(discovery, oldPath) : [];
    const isTest = componentsMatchingTestGlob(discovery, file).length > 0;
    const fixture = discovery.fixtures.has(file) || isFixturePath(file);
    const documentation = isDocumentationPath(file) && !isExecutableSourcePath(file);
    const owners = [...new Set([...sourceOwners, ...oldSourceOwners])];
    const mappingSelected = applyMappings({file, config, discovery, selection}) +
      applyCoverage({files: [file, oldPath].filter(Boolean), coverageMap, discovery, selection});

    if (isTest) {
      if (change.status === 'D' || (change.status === 'R' && !discovery.testById.has(file))) {
        for (const componentId of new Set([...componentsMatchingTestGlob(discovery, file), ...(oldPath ? componentsMatchingTestGlob(discovery, oldPath) : [])])) {
          selection.fallback(componentId, 'fallback-deleted-test', `${oldPath ?? file} was deleted or renamed`);
        }
      } else {
        selection.add(file, 'changed-test', `${file} changed (${change.status})`);
      }
    }

    let triggered = false;
    for (const componentId of owners) {
      const component = discovery.components.find((entry) => entry.id === componentId);
      for (const pattern of component.triggers) {
        if (!matchesAny(file, [pattern])) continue;
        selection.addComponentTests(componentId, 'component-trigger', `${file} matches component trigger ${pattern}`);
        triggered = true;
      }
    }

    // Graphify edges only recommend. They are not counted as discovered
    // dependents, so every fallback below still applies (REQ-GRAPH-027).
    if (!isTest) {
      for (const [dependent, distance] of graphifyDependents(graphifyEdges, [file, oldPath].filter(Boolean))) {
        if (discovery.testById.has(dependent)) {
          selection.add(dependent, 'graphify-recommendation', `${file} reaches ${dependent} in the Graphify graph (distance ${distance})`);
        }
      }
    }

    if (owners.length > 0 && !isTest) {
      const reachable = reverseClosure(graph, [oldPath, file].filter(Boolean));
      for (const [candidate, distance] of reachable) {
        if (!discovery.testById.has(candidate)) continue;
        selection.add(
          candidate,
          distance === 1 ? 'direct-dependency' : 'transitive-dependency',
          `${file} affects ${candidate}`
        );
      }
      const dependentHits = [...reachable.keys()].filter((candidate) => discovery.testById.has(candidate)).length;
      for (const componentId of owners) {
        const component = discovery.components.find((entry) => entry.id === componentId);
        for (const candidate of namingCandidates(file, component, discovery)) {
          selection.add(candidate, 'naming-convention', `${file} has a matching test name`);
        }
      }
      const uncertain = graph.dynamic.has(file) || graph.unresolved.has(file) ||
        [...reachable.keys()].some((candidate) => discovery.testById.has(candidate) && (graph.dynamic.has(candidate) || graph.unresolved.has(candidate)));
      for (const componentId of owners) {
        if (uncertain) {
          selection.fallback(componentId, 'fallback-unknown-dependency', `${file} or a selected test has dynamic or unresolved dependencies`);
        } else if (change.status === 'D' || change.status === 'R') {
          selection.fallback(componentId, 'fallback-deleted-source', `${oldPath ?? file} was deleted or renamed`);
        } else if (dependentHits === 0 && mappingSelected === 0 && !triggered) {
          selection.fallback(componentId, 'fallback-no-dependents', `${file} has no discoverable test dependents`);
        }
      }
    }

    if (fixture) {
      const before = selection.tests.size;
      for (const [candidate] of reverseClosure(graph, [file])) {
        if (discovery.testById.has(candidate)) selection.add(candidate, 'direct-dependency', `${file} is a shared fixture`);
      }
      if (selection.tests.size === before && mappingSelected === 0) {
        const fixtureOwnerIds = fixtureOwners(file, discovery);
        if (fixtureOwnerIds.length === 0) {
          selection.fallback(null, 'fallback-shared-fixture', `${file} is a fixture with no owning component`);
        } else {
          for (const owner of fixtureOwnerIds) selection.fallback(owner, 'fallback-shared-fixture', `${file} is a shared fixture`);
        }
      }
    }

    if (documentation) selection.note(`${file} is documentation-only`);
    if (!isTest && !fixture && owners.length === 0 && !documentation && mappingSelected === 0) {
      if (isBuildConfigPath(file)) {
        selection.fallback(null, 'fallback-build-config', `${file} is a build or dependency configuration file`);
      } else {
        selection.fallback(null, 'fallback-unknown-impact', `${file} is not mapped to a component`);
      }
    }
  }

  addRegressionCases();

  for (const pattern of config.selection.mandatory_smoke) {
    for (const test of allTests()) {
      if (matchesAny(test, [pattern])) selection.add(test, 'mandatory-smoke', `matches ${pattern}`);
    }
  }

  return selection.finish({mode, fullSuite: false});
}

function applyMappings({file, config, discovery, selection}) {
  let selected = 0;
  for (const mapping of coveredByMapping(file, config)) {
    for (const pattern of mapping.include) {
      for (const test of discovery.testById.keys()) {
        if (!matchesAny(test, [pattern])) continue;
        if (mapping.exclude.length > 0 && matchesAny(test, mapping.exclude)) continue;
        if (selection.add(test, 'explicit-mapping', `${file} matches ${mapping.changed.join(', ')}`)) selected += 1;
      }
    }
  }
  return selected;
}

// A coverage map adds the tests that executed a changed file. A mapped test that
// is no longer discovered is noted and skipped, like a stale regression case.
function applyCoverage({files, coverageMap, discovery, selection}) {
  let selected = 0;
  for (const file of files) {
    for (const test of testsCovering(coverageMap, file)) {
      if (selection.add(test, 'coverage-map', `${test} executed ${file}`)) selected += 1;
      else selection.note(`Coverage map names ${test}, which is not a discovered test; it was not selected`);
    }
  }
  return selected;
}

export function explainFile({file, config, discovery, graph, regressionCases = [], coverageMap = null, graphifyEdges = null}) {
  const owners = componentsMatchingSourceGlob(discovery, file);
  const isTest = componentsMatchingTestGlob(discovery, file).length > 0;
  const fixture = discovery.fixtures.has(file) || isFixturePath(file);
  const classification = isTest
    ? 'test'
    : fixture
      ? 'fixture'
      : owners.length > 0
        ? 'source'
        : isDocumentationPath(file) ? 'documentation' : isBuildConfigPath(file) ? 'build-config' : 'unknown';
  return {
    file,
    classification,
    components: owners,
    mappings: coveredByMapping(file, config).map((mapping) => ({changed: mapping.changed, include: mapping.include})),
    full_suite_triggers: config.full_suite_triggers.filter((pattern) => matchesAny(file, [pattern])),
    component_triggers: discovery.components
      .filter((component) => component.triggers.some((pattern) => matchesAny(file, [pattern])))
      .map((component) => component.id),
    dependent_tests: [...dependentsOf(graph, file)].filter((dependent) => discovery.testById.has(dependent)).sort((left, right) => left.localeCompare(right, 'en')),
    selection: selectTests({config, discovery, graph, changes: [{status: 'M', path: file}], regressionCases, coverageMap, graphifyEdges})
  };
}

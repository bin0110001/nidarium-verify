import path from 'node:path';
import {ConfigError} from './errors.js';
import {componentsMatchingSourceGlob, componentsMatchingTestGlob} from './discovery.js';
import {matchesAny} from './glob.js';
import {dependentsOf, reverseClosure} from './graph.js';
import {
  isBuildConfigPath,
  isDocumentationPath,
  isExecutableSourcePath,
  isFixturePath
} from './util.js';

const RULE_ORDER = [
  'changed-test',
  'explicit-mapping',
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
  return `${reason.rule}\0${reason.detail}\0${(reason.via ?? []).join('>')}`;
}

class Selection {
  constructor(discovery, config) {
    this.discovery = discovery;
    this.config = config;
    this.tests = new Map();
    this.fallbacks = [];
    this.notes = [];
    this.fallbackKeys = new Set();
    this.noteKeys = new Set();
  }

  add(testPath, rule, detail, via = []) {
    const component = this.discovery.testById.get(testPath);
    if (!component) return false;
    const reason = {rule, detail, via};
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

  fallback(componentId, rule, detail, via = []) {
    const component = componentId ? this.discovery.components.find((entry) => entry.id === componentId) : null;
    const tests = component ? [...component.testFiles] : this.discovery.tests.map((test) => test.path);
    if (tests.length === 0) {
      this.note(`Fallback ${rule} found no tests for ${componentId ?? 'the repository'}`);
    }
    for (const test of tests) this.add(test, rule, detail, via);
    const key = `${rule}\0${componentId ?? '*'}\0${detail}`;
    if (this.fallbackKeys.has(key)) return;
    this.fallbackKeys.add(key);
    this.fallbacks.push({
      rule,
      component: componentId ?? null,
      detail,
      tests: tests.length,
      via
    });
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
          return order !== 0 ? order : `${left.detail}\0${(left.via ?? []).join('>')}`.localeCompare(`${right.detail}\0${(right.via ?? []).join('>')}`, 'en');
        })
      }))
      .sort((left, right) => left.path.localeCompare(right.path, 'en'));
    const fallbacks = [...this.fallbacks].sort((left, right) => `${left.rule}\0${left.component ?? ''}`.localeCompare(`${right.rule}\0${right.component ?? ''}`, 'en'));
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

function fixtureOwnersFor(file, discovery) {
  const owners = new Set(discovery.fixtureOwners.get(file) ?? []);
  for (const component of discovery.components) {
    if (component.testFiles.some((test) => test.startsWith(`${path.posix.dirname(file)}/`))) owners.add(component.id);
  }
  return [...owners].sort((left, right) => left.localeCompare(right, 'en'));
}

function coveredByMapping(file, config) {
  return config.mappings.filter((mapping) => matchesAny(file, mapping.changed));
}

function validateMappingTargets(config, discovery) {
  const allTests = new Set(discovery.testById.keys());
  for (const [index, mapping] of config.mappings.entries()) {
    for (const pattern of mapping.include) {
      const matched = [...allTests].filter((test) => matchesAny(test, [pattern]));
      if (matched.length === 0) {
        throw new ConfigError(`mappings[${index}].include pattern "${pattern}" matches no discovered test`);
      }
    }
  }
}

function validateSmoke(config, discovery) {
  for (const pattern of config.selection.mandatory_smoke) {
    if (![...discovery.testById.keys()].some((test) => matchesAny(test, [pattern]))) {
      throw new ConfigError(`selection.mandatory_smoke pattern "${pattern}" matches no discovered test`);
    }
  }
}

export function selectTests({config, discovery, graph, baseline = null, changes, mode = 'affected'}) {
  validateMappingTargets(config, discovery);
  validateSmoke(config, discovery);
  const selection = new Selection(discovery, config);
  const allTests = () => discovery.tests.map((test) => test.path);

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

  for (const change of changes.sort((left, right) => left.path.localeCompare(right.path, 'en'))) {
    const file = change.path;
    const oldPath = change.oldPath ?? null;
    const sourceOwners = [...new Set([
      ...(discovery.sourceOwners.get(file) ?? []),
      ...componentsMatchingSourceGlob(discovery, file)
    ])];
    const oldSourceOwners = oldPath ? [...new Set([
      ...(discovery.sourceOwners.get(oldPath) ?? []),
      ...componentsMatchingSourceGlob(discovery, oldPath)
    ])] : [];
    const testOwners = [...new Set([
      ...(discovery.testById.get(file) ? [discovery.testById.get(file)] : []),
      ...componentsMatchingTestGlob(discovery, file)
    ])];
    const oldTestOwners = oldPath ? [...new Set([
      ...(discovery.testById.get(oldPath) ? [discovery.testById.get(oldPath)] : []),
      ...componentsMatchingTestGlob(discovery, oldPath)
    ])] : [];
    const isTest = testOwners.length > 0;
    const fixture = discovery.fixtures.has(file) || isFixturePath(file);
    const documentation = isDocumentationPath(file) && !isExecutableSourcePath(file);
    const mappings = coveredByMapping(file, config);
    let mappingSelected = 0;

    for (const mapping of mappings) {
      for (const pattern of mapping.include) {
        for (const test of discovery.testById.keys()) {
          if (!matchesAny(test, [pattern])) continue;
          if (mapping.exclude.length > 0 && matchesAny(test, mapping.exclude)) continue;
          if (selection.add(test, 'explicit-mapping', `${file} matches ${mapping.changed.join(', ')}`)) mappingSelected += 1;
        }
      }
    }

    if (isTest) {
      if (change.status === 'D' || (change.status === 'R' && !discovery.testById.has(file))) {
        for (const componentId of [...new Set([...testOwners, ...oldTestOwners])]) {
          selection.fallback(componentId, 'fallback-deleted-test', `${oldPath ?? file} was deleted or renamed`);
        }
      } else {
        selection.add(file, 'changed-test', `${file} changed (${change.status})`);
      }
    }

    for (const componentId of [...new Set([...sourceOwners, ...oldSourceOwners])]) {
      const component = discovery.components.find((entry) => entry.id === componentId);
      if (!component) continue;
      for (const pattern of component.triggers) {
        if (matchesAny(file, [pattern])) {
          selection.addComponentTests(componentId, 'component-trigger', `${file} matches component trigger ${pattern}`);
          mappingSelected += 1;
        }
      }
      let dependencyHits = 0;
      const reachable = isTest ? new Map() : reverseClosure(graph, [oldPath, file].filter(Boolean), {
        baseline,
        oldPaths: new Map(oldPath ? [[oldPath, oldPath]] : [])
      });
      if (!isTest) {
        for (const [candidate, hit] of reachable) {
          if (!discovery.testById.has(candidate)) continue;
          dependencyHits += 1;
          selection.add(
            candidate,
            hit.distance === 1 ? 'direct-dependency' : 'transitive-dependency',
            `${file} affects ${candidate}`,
            hit.chain
          );
        }
        for (const candidate of namingCandidates(file, component, discovery)) {
          selection.add(candidate, 'naming-convention', `${file} has a matching test name`);
        }
      }
      const uncertainDependency = graph.dynamic.has(file) || graph.parseErrors?.has(file) || graph.unresolved?.has(file) ||
        [...reachable.keys()].some((candidate) => discovery.testById.has(candidate) &&
          (graph.dynamic.has(candidate) || graph.parseErrors?.has(candidate) || graph.unresolved?.has(candidate)));
      if (uncertainDependency && !isTest) {
        selection.fallback(componentId, 'fallback-unknown-dependency', `${file} or a selected test has dynamic or unresolved dependencies`);
      } else if ((change.status === 'D' || (change.status === 'R' && oldPath)) && !isTest) {
        selection.fallback(componentId, 'fallback-deleted-source', `${oldPath ?? file} was deleted or renamed`);
      } else if (dependencyHits === 0 && mappingSelected === 0 && !isTest) {
        selection.fallback(componentId, 'fallback-no-dependents', `${file} has no discoverable test dependents`);
      }
    }

    if (fixture) {
      const fixtureOwners = fixtureOwnersFor(file, discovery);
      const before = selection.tests.size;
      const reachable = reverseClosure(graph, [file], {baseline});
      for (const [candidate] of reachable) {
        if (discovery.testById.has(candidate)) selection.add(candidate, 'direct-dependency', `${file} is a shared fixture`);
      }
      if (selection.tests.size === before && mappingSelected === 0) {
        if (fixtureOwners.length === 0) {
          selection.fallback(null, 'fallback-shared-fixture', `${file} is a fixture with no owning component`);
        } else {
          for (const owner of fixtureOwners) selection.fallback(owner, 'fallback-shared-fixture', `${file} is a shared fixture`);
        }
      }
    }

    if (documentation) selection.note(`${file} is documentation-only`);
    const knownSource = sourceOwners.length > 0 || oldSourceOwners.length > 0;
    if (!isTest && !fixture && !knownSource && !documentation && mappingSelected === 0) {
      if (isBuildConfigPath(file)) {
        selection.fallback(null, 'fallback-build-config', `${file} is a build or dependency configuration file`);
      } else {
        const unknown = config.selection.unknown_impact;
        const componentFallback = unknown === 'component' || unknown === 'component_or_full';
        if (componentFallback && (sourceOwners.length > 0 || oldSourceOwners.length > 0)) {
          for (const componentId of [...new Set([...sourceOwners, ...oldSourceOwners])]) {
            selection.fallback(componentId, 'fallback-unknown-impact', `${file} is not mapped to a component`);
          }
        } else {
          selection.fallback(null, 'fallback-unknown-impact', `${file} is not mapped to a component`);
        }
      }
    }
  }

  for (const pattern of config.selection.mandatory_smoke) {
    for (const test of allTests()) {
      if (matchesAny(test, [pattern])) selection.add(test, 'mandatory-smoke', `matches ${pattern}`);
    }
  }

  return selection.finish({mode, fullSuite: false});
}

export function explainFile({file, config, discovery, graph, baseline = null}) {
  const owners = discovery.sourceOwners.get(file) ?? [];
  const isTest = discovery.testById.has(file);
  const fixture = discovery.fixtures.has(file) || isFixturePath(file);
  const mappings = coveredByMapping(file, config);
  const triggers = config.full_suite_triggers.filter((pattern) => matchesAny(file, [pattern]));
  const componentTriggers = discovery.components
    .filter((component) => component.triggers.some((pattern) => matchesAny(file, [pattern])))
    .map((component) => component.id);
  const selection = selectTests({config, discovery, graph, baseline, changes: [{status: 'M', path: file}]});
  return {
    file,
    classification: isTest ? 'test' : fixture ? 'fixture' : owners.length > 0 ? 'source' : isDocumentationPath(file) ? 'documentation' : isBuildConfigPath(file) ? 'build-config' : 'unknown',
    components: owners,
    is_test: isTest,
    is_fixture: fixture,
    mappings: mappings.map((mapping) => ({changed: mapping.changed, include: mapping.include})),
    full_suite_triggers: triggers,
    component_triggers: componentTriggers,
    dependent_tests: [...dependentsOf(graph, file, baseline)].filter((dependent) => discovery.testById.has(dependent)).sort((left, right) => left.localeCompare(right, 'en')),
    selection
  };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {makeRepo} from './helpers.js';
import {BASELINE_COMPARISON_SCHEMA} from '../../shared/scripts/impact/baseline.js';

const lintTool = `import fs from 'node:fs';
let bad = false;
for (const file of process.argv.slice(2)) {
  const lines = fs.readFileSync(file, 'utf8').split(/\\r?\\n/);
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].includes('BAD')) {
      console.log(file + ':' + (index + 1) + ':1: avoid BAD');
      bad = true;
    }
  }
}
process.exit(bad ? 1 : 0);
`;

function config(extra = {}) {
  return {
    version: 1,
    components: [{id: 'app', adapter: 'node', source: ['src/**'], tests: ['tests/*.test.js']}],
    static_checks: [{
      id: 'lint-js',
      category: 'lint',
      command: [process.execPath, 'tools/lint.mjs', '{files}'],
      files: ['src/**/*.js'],
      parser: 'location-lines'
    }],
    ...extra
  };
}

const baseFiles = {
  'src/app.js': 'export const value = 1;\n',
  'src/other.js': 'export const other = 1;\n',
  'tools/lint.mjs': lintTool,
  'nidarium-verify.json': `${JSON.stringify(config(), null, 2)}\n`
};

test('static --baseline classifies unchanged, new, worsened, resolved and indeterminate findings', (t) => {
  const repo = makeRepo(t, baseFiles);
  repo.write({'src/app.js': '// BAD\nexport const value = 2;\n'});
  let result = repo.run(['static', '--format', 'json']);
  assert.equal(result.status, 3, result.stderr || result.stdout);
  const baseline = JSON.parse(result.stdout);
  assert.match(baseline.config_sha256, /^sha256:/);
  assert.equal(baseline.findings.length, 1);
  assert.match(baseline.findings[0].fingerprint, /^sha256:/);
  repo.write({'baseline.json': `${JSON.stringify(baseline, null, 2)}\n`});

  const warningBaseline = structuredClone(baseline);
  warningBaseline.findings[0].severity = 'warning';
  repo.write({'baseline-warning.json': `${JSON.stringify(warningBaseline, null, 2)}\n`});

  repo.write({'src/app.js': 'const note = 1;\n// BAD\nexport const value = 3;\n'});
  result = repo.run(['static', '--baseline', 'baseline.json', '--format', 'json']);
  assert.equal(result.status, 3, result.stderr || result.stdout);
  let output = JSON.parse(result.stdout);
  assert.equal(output.baseline.schema, BASELINE_COMPARISON_SCHEMA);
  assert.equal(output.baseline.path, 'baseline.json');
  assert.equal(output.baseline.status, 'compatible');
  assert.match(output.baseline.sha256, /^sha256:/);
  assert.equal(output.baseline.classifications.length, 1);
  assert.equal(output.baseline.classifications[0].classification, 'unchanged');
  assert.equal(output.baseline.classifications[0].finding.range.start.line, 2);
  assert.equal(
    output.baseline.classifications[0].finding.fingerprint,
    baseline.findings[0].fingerprint
  );

  result = repo.run(['static', '--baseline', 'baseline-warning.json', '--format', 'json']);
  assert.equal(result.status, 3, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.baseline.classifications[0].classification, 'worsened');

  repo.write({'src/app.js': '// BAD\n// BAD\nexport const value = 4;\n'});
  result = repo.run(['static', '--baseline', 'baseline.json', '--format', 'json']);
  assert.equal(result.status, 3, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  const counts = output.baseline.classifications.reduce((memo, entry) => {
    memo[entry.classification] = (memo[entry.classification] ?? 0) + 1;
    return memo;
  }, {});
  assert.deepEqual(counts, {new: 1, unchanged: 1});

  const bothBaseline = structuredClone(baseline);
  bothBaseline.findings.push({
    ...baseline.findings[0],
    path: 'src/other.js',
    fingerprint: undefined
  });
  repo.write({'baseline-both.json': `${JSON.stringify(bothBaseline, null, 2)}\n`});
  repo.write({
    'src/app.js': 'export const value = 5;\n',
    'src/other.js': 'export const other = 1;\n'
  });
  result = repo.run(['static', '--baseline', 'baseline-both.json', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.status, 'passed');
  assert.deepEqual(
    output.baseline.classifications.map((entry) => [entry.classification, entry.finding.path]),
    [['resolved', 'src/app.js'], ['indeterminate', 'src/other.js']]
  );
  assert.match(output.baseline.classifications[1].reason, /not analyzed/);

  let human = repo.run(['static', '--baseline', 'baseline-both.json']);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /Baseline: compatible \(baseline-both\.json\)/);
  assert.match(human.stdout, /Baseline classifications:/);

  result = repo.run(['plan', '--baseline', 'baseline.json']);
  assert.equal(result.status, 4, result.stderr || result.stdout);
  assert.match(result.stderr, /--baseline is only valid for syntax and static/);

  result = repo.run(['static', '--baseline', 'baseline.json', '--plan']);
  assert.equal(result.status, 4, result.stderr || result.stdout);
  assert.match(result.stderr, /--baseline cannot be combined with --plan/);
});

test('static --baseline matches findings after rename and reports missing or incompatible baselines', (t) => {
  const repo = makeRepo(t, {
    ...baseFiles,
    'src/old.js': '// BAD\nexport const old = 1;\n'
  });
  repo.write({'src/old.js': '// BAD\nexport const old = 2;\n'});
  let result = repo.run(['static', '--format', 'json']);
  assert.equal(result.status, 3, result.stderr || result.stdout);
  const baseline = JSON.parse(result.stdout);
  repo.write({'baseline.json': `${JSON.stringify(baseline, null, 2)}\n`});

  repo.git('mv', 'src/old.js', 'src/new.js');
  repo.write({'src/new.js': 'const note = 1;\n// BAD\nexport const old = 3;\n'});
  result = repo.run(['static', '--baseline', 'baseline.json', '--format', 'json']);
  assert.equal(result.status, 3, result.stderr || result.stdout);
  let output = JSON.parse(result.stdout);
  assert.equal(output.baseline.status, 'compatible');
  assert.equal(output.baseline.classifications.length, 1);
  assert.equal(output.baseline.classifications[0].classification, 'unchanged');
  assert.equal(output.baseline.classifications[0].finding.path, 'src/new.js');

  repo.write({'nidarium-verify.json': `${JSON.stringify(config({
    static_checks: [{...config().static_checks[0], id: 'lint-renamed'}]
  }), null, 2)}\n`});
  result = repo.run(['static', '--baseline', 'baseline.json', '--format', 'json']);
  assert.equal(result.status, 5, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.baseline.status, 'incompatible');
  assert.match(output.baseline.reason, /configuration digest/);
  assert.equal(output.baseline.classifications[0].classification, 'indeterminate');

  repo.write({'nidarium-verify.json': `${JSON.stringify(config(), null, 2)}\n`});
  result = repo.run(['static', '--baseline', 'missing-baseline.json', '--format', 'json']);
  assert.equal(result.status, 5, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.baseline.status, 'missing');
  assert.match(output.baseline.reason, /was not found/);
  assert.equal(output.baseline.classifications[0].classification, 'indeterminate');

  repo.write({'bad-baseline.json': '{not json\n'});
  result = repo.run(['static', '--baseline', 'bad-baseline.json', '--format', 'json']);
  assert.equal(result.status, 5, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.baseline.status, 'incompatible');
  assert.match(output.baseline.reason, /not valid JSON/);

  const wrongProvider = structuredClone(baseline);
  wrongProvider.provider.version = 99;
  repo.write({'provider-baseline.json': `${JSON.stringify(wrongProvider, null, 2)}\n`});
  result = repo.run(['static', '--baseline', 'provider-baseline.json', '--format', 'json']);
  assert.equal(result.status, 5, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.baseline.status, 'incompatible');
  assert.match(output.baseline.reason, /provider does not match/);

  const analyzerBaseline = structuredClone(baseline);
  analyzerBaseline.analyzer = {id: 'node', version: process.version};
  repo.write({'analyzer-baseline.json': `${JSON.stringify(analyzerBaseline, null, 2)}\n`});
  result = repo.run(['static', '--baseline', 'analyzer-baseline.json', '--format', 'json']);
  assert.equal(result.status, 5, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.baseline.status, 'incompatible');
  assert.match(output.baseline.reason, /does not report/);
  assert.equal(output.baseline.classifications[0].classification, 'indeterminate');

  const badPath = structuredClone(baseline);
  badPath.findings[0].path = './src/old.js';
  repo.write({'path-baseline.json': `${JSON.stringify(badPath, null, 2)}\n`});
  result = repo.run(['static', '--baseline', 'path-baseline.json', '--format', 'json']);
  assert.equal(result.status, 5, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.baseline.status, 'incompatible');
  assert.match(output.baseline.reason, /normalized repository-relative path/);
});

test('syntax --baseline classifies findings without a configuration digest', (t) => {
  const repo = makeRepo(t, {
    'src/bad.js': 'const x = 1;\nconsole.log(2);\n',
    'src/good.js': 'export const value = 1;\n'
  });
  repo.write({'src/bad.js': 'const x = 1;\nconsole.log(;\n'});
  let result = repo.run(['syntax', '--format', 'json']);
  assert.equal(result.status, 3, result.stderr || result.stdout);
  const baseline = JSON.parse(result.stdout);
  assert.equal(baseline.config_sha256, undefined);
  assert.deepEqual(baseline.analyzer, {id: 'node', version: process.version});
  repo.write({'syntax-baseline.json': `${JSON.stringify(baseline, null, 2)}\n`});
  const empty = structuredClone(baseline);
  empty.findings = [];
  repo.write({'syntax-empty.json': `${JSON.stringify(empty, null, 2)}\n`});
  const wrongAnalyzer = structuredClone(baseline);
  wrongAnalyzer.analyzer.version = '0.0.0';
  repo.write({'syntax-wrong-analyzer.json': `${JSON.stringify(wrongAnalyzer, null, 2)}\n`});
  const missingAnalyzer = structuredClone(baseline);
  delete missingAnalyzer.analyzer;
  repo.write({'syntax-missing-analyzer.json': `${JSON.stringify(missingAnalyzer, null, 2)}\n`});
  const wrongProvider = structuredClone(baseline);
  wrongProvider.provider.version = 99;
  repo.write({'syntax-wrong-provider.json': `${JSON.stringify(wrongProvider, null, 2)}\n`});

  repo.write({'src/bad.js': 'const note = 1;\nconst x = 1;\nconsole.log(;\n'});
  result = repo.run(['syntax', '--baseline', 'syntax-baseline.json', '--format', 'json']);
  assert.equal(result.status, 3, result.stderr || result.stdout);
  let output = JSON.parse(result.stdout);
  assert.equal(output.baseline.status, 'compatible');
  assert.equal(output.baseline.config_sha256, null);
  assert.equal(output.baseline.classifications.length, 1);
  assert.equal(output.baseline.classifications[0].classification, 'unchanged');
  assert.equal(output.baseline.classifications[0].finding.range.start.line, 3);

  result = repo.run(['syntax', '--baseline', 'syntax-empty.json', '--format', 'json']);
  assert.equal(result.status, 3, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.baseline.status, 'compatible');
  assert.equal(output.baseline.classifications.length, 1);
  assert.equal(output.baseline.classifications[0].classification, 'new');

  for (const file of ['syntax-wrong-analyzer.json', 'syntax-missing-analyzer.json']) {
    result = repo.run(['syntax', '--baseline', file, '--format', 'json']);
    assert.equal(result.status, 5, result.stderr || result.stdout);
    output = JSON.parse(result.stdout);
    assert.equal(output.baseline.status, 'incompatible');
    assert.match(output.baseline.reason, /analyzer does not match/);
    assert.equal(output.baseline.classifications[0].classification, 'indeterminate');
  }

  result = repo.run(['syntax', '--baseline', 'syntax-wrong-provider.json', '--format', 'json']);
  assert.equal(result.status, 5, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.baseline.status, 'incompatible');
  assert.match(output.baseline.reason, /provider does not match/);
  assert.equal(output.baseline.classifications[0].classification, 'indeterminate');

  repo.write({'src/bad.js': 'const x = 2;\nconsole.log(2);\n'});
  result = repo.run(['syntax', '--baseline', 'syntax-baseline.json', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.status, 'passed');
  assert.equal(output.baseline.status, 'compatible');
  assert.equal(output.baseline.classifications.length, 1);
  assert.equal(output.baseline.classifications[0].classification, 'resolved');
});

test('static --baseline reports indeterminate findings when recorded tool identity changes', (t) => {
  const versionedConfig = () => config({
    static_checks: [{
      ...config().static_checks[0],
      version_command: [process.execPath, 'tools/version.mjs']
    }]
  });
  const repo = makeRepo(t, {
    ...baseFiles,
    'tools/version.mjs': "import fs from 'node:fs';\nconsole.log('linter ' + fs.readFileSync('tools/version.txt', 'utf8').trim());\n",
    'tools/version.txt': '1.0.0\n',
    'nidarium-verify.json': `${JSON.stringify(versionedConfig(), null, 2)}\n`
  });
  repo.write({'src/app.js': '// BAD\nexport const value = 2;\n'});
  let result = repo.run(['static', '--format', 'json']);
  assert.equal(result.status, 3, result.stderr || result.stdout);
  const baseline = JSON.parse(result.stdout);
  assert.deepEqual(baseline.tools['lint-js'], {name: 'command', version: '1.0.0', source: 'config'});
  repo.write({'baseline.json': result.stdout});

  repo.write({'tools/version.txt': '2.0.0\n'});
  result = repo.run(['static', '--baseline', 'baseline.json', '--format', 'json']);
  assert.equal(result.status, 5, result.stderr || result.stdout);
  let output = JSON.parse(result.stdout);
  assert.equal(output.baseline.status, 'incompatible');
  assert.match(output.baseline.reason, /baseline tool identity for lint-js does not match/);
  assert.match(output.baseline.reason, /saved command 1\.0\.0/);
  assert.match(output.baseline.reason, /current command 2\.0\.0/);
  assert.equal(output.baseline.classifications.length, 1);
  assert.equal(output.baseline.classifications[0].classification, 'indeterminate');

  let human = repo.run(['static', '--baseline', 'baseline.json']);
  assert.equal(human.status, 5, human.stderr || human.stdout);
  assert.match(human.stdout, /Baseline: incompatible/);
  assert.match(human.stdout, /indeterminate lint-js src\/app\.js/);

  repo.write({'tools/version.txt': '1.0.0\n'});
  result = repo.run(['static', '--baseline', 'baseline.json', '--format', 'json']);
  assert.equal(result.status, 3, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.baseline.status, 'compatible');
  assert.equal(output.baseline.classifications[0].classification, 'unchanged');

  const oldBaseline = structuredClone(baseline);
  delete oldBaseline.tools;
  repo.write({'old-baseline.json': `${JSON.stringify(oldBaseline, null, 2)}\n`});
  result = repo.run(['static', '--baseline', 'old-baseline.json', '--format', 'json']);
  assert.equal(result.status, 5, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.baseline.status, 'incompatible');
  assert.match(output.baseline.reason, /no recorded tool identity/);
  assert.equal(output.baseline.classifications[0].classification, 'indeterminate');

  const movedTool = structuredClone(baseline);
  movedTool.tools['lint-js'].source = 'host';
  repo.write({'moved-baseline.json': `${JSON.stringify(movedTool, null, 2)}\n`});
  result = repo.run(['static', '--baseline', 'moved-baseline.json', '--format', 'json']);
  assert.equal(result.status, 5, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.baseline.status, 'incompatible');
  assert.match(output.baseline.reason, /does not match/);
  assert.equal(output.baseline.classifications[0].classification, 'indeterminate');
});

test('static --baseline keeps baseline findings indeterminate after a parser failure', (t) => {
  const repo = makeRepo(t, baseFiles);
  repo.write({'src/app.js': '// BAD\nexport const value = 2;\n'});
  let result = repo.run(['static', '--format', 'json']);
  assert.equal(result.status, 3, result.stderr || result.stdout);
  repo.write({'baseline.json': result.stdout});

  repo.write({
    'tools/lint.mjs': "console.log('unexpected output without a location');\nprocess.exit(1);\n"
  });
  result = repo.run(['static', '--baseline', 'baseline.json', '--format', 'json']);
  assert.equal(result.status, 5, result.stderr || result.stdout);
  const output = JSON.parse(result.stdout);
  assert.equal(output.status, 'parser-failure');
  assert.equal(output.baseline.status, 'compatible');
  assert.equal(output.baseline.classifications.length, 1);
  assert.equal(output.baseline.classifications[0].classification, 'indeterminate');
  assert.match(output.baseline.classifications[0].reason, /parser-failure/);
});

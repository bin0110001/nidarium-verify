import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {makeRepo} from './helpers.js';
import {parseLocationFindings, runConfiguredStatic} from '../../shared/scripts/impact/static-checks.js';

const lintTool = `import fs from 'node:fs';
let bad = false;
for (const file of process.argv.slice(2)) {
  if (fs.readFileSync(file, 'utf8').includes('BAD')) {
    console.log(\`\${file}:1:5: avoid BAD\`);
    bad = true;
  }
}
process.exit(bad ? 1 : 0);
`;

function staticConfig(extra = {}) {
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

test('static reports normalized findings for configured checks', (t) => {
  const repo = makeRepo(t, {
    'src/app.js': 'export const value = 1;\n',
    'tools/lint.mjs': lintTool,
    'nidarium-verify.json': `${JSON.stringify(staticConfig(), null, 2)}\n`
  });
  repo.write({'src/app.js': '// BAD\nexport const value = 2;\n'});
  let result = repo.run(['static', '--format', 'json']);
  assert.equal(result.status, 3, result.stderr || result.stdout);
  const output = JSON.parse(result.stdout);
  assert.equal(output.schema, 'nidarium-verify-static/v1');
  assert.equal(output.command, 'static');
  assert.equal(output.provider.id, 'configured-static');
  assert.equal(output.provider.category, 'static');
  assert.equal(output.status, 'findings');
  assert.deepEqual(output.checked, ['src/app.js']);
  assert.deepEqual(output.unsupported, []);
  assert.equal(output.findings.length, 1);
  const finding = output.findings[0];
  assert.equal(finding.provider, 'configured-static');
  assert.equal(finding.rule, 'lint-js');
  assert.equal(finding.severity, 'error');
  assert.equal(finding.path, 'src/app.js');
  assert.deepEqual(finding.range, {start: {line: 1, column: 5}, end: null});
  assert.equal(finding.message, 'avoid BAD');

  repo.write({'src/app.js': 'export const value = 3;\n'});
  result = repo.run(['static', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const passed = JSON.parse(result.stdout);
  assert.equal(passed.status, 'passed');
  assert.deepEqual(passed.checked, ['src/app.js']);
  assert.deepEqual(passed.findings, []);
});

test('static reports unsupported scope, no files and invalid configuration', (t) => {
  const repo = makeRepo(t, {
    'src/app.js': 'export const value = 1;\n',
    'docs/guide.md': '# Guide\n',
    'tools/lint.mjs': lintTool,
    'nidarium-verify.json': `${JSON.stringify(staticConfig(), null, 2)}\n`
  });
  let result = repo.run(['static', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  let output = JSON.parse(result.stdout);
  assert.equal(output.status, 'no-files');
  assert.deepEqual(output.checked, []);

  repo.write({'docs/guide.md': '# Changed\n'});
  result = repo.run(['static', '--format', 'json']);
  assert.equal(result.status, 5, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.status, 'unsupported');
  assert.deepEqual(output.unsupported, ['docs/guide.md']);

  repo.write({'nidarium-verify.json': `${JSON.stringify(staticConfig({
    static_checks: [{...staticConfig().static_checks[0], category: 'bogus'}]
  }), null, 2)}\n`});
  result = repo.run(['static']);
  assert.equal(result.status, 4, result.stderr || result.stdout);
  assert.match(result.stderr, /category/);

  repo.write({'nidarium-verify.json': `${JSON.stringify({
    version: 1,
    components: [{id: 'app', adapter: 'node', source: ['src/**'], tests: ['tests/*.test.js']}]
  }, null, 2)}\n`});
  result = repo.run(['static']);
  assert.equal(result.status, 4, result.stderr || result.stdout);
  assert.match(result.stderr, /No static_checks/);
});

test('static reports explicit missing tool, parser failure, timeout and missing file outcomes', (t) => {
  const repo = makeRepo(t, {'src/a.js': 'export const a = 1;\n', 'src/b.js': 'export const b = 1;\n'});
  repo.write({'src/a.js': 'export const a = 2;\n', 'src/b.js': 'export const b = 2;\n'});
  const changes = [{status: 'M', path: 'src/a.js'}, {status: 'M', path: 'src/b.js'}];
  const check = [{
    id: 'lint-js',
    category: 'lint',
    command: ['tool', '--flag', '{files}'],
    files: ['src/**/*.js'],
    parser: 'location-lines'
  }];
  let seen = null;
  let output = runConfiguredStatic({
    root: repo.root,
    changes,
    checks: check,
    spawn: (command, args) => {
      seen = {command, args};
      return {status: 0, stdout: '', stderr: ''};
    }
  });
  assert.equal(output.status, 'passed');
  assert.deepEqual(output.checked, ['src/a.js', 'src/b.js']);
  assert.deepEqual(output.scope_expansions, []);
  assert.deepEqual(seen, {command: 'tool', args: ['--flag', 'src/a.js', 'src/b.js']});

  output = runConfiguredStatic({
    root: repo.root,
    changes,
    checks: [{...check[0], command: ['tool']}],
    spawn: (command, args) => {
      seen = {command, args};
      return {status: 0, stdout: '', stderr: ''};
    }
  });
  assert.equal(output.status, 'passed');
  assert.deepEqual(seen, {command: 'tool', args: []});
  assert.deepEqual(output.scope_expansions, [
    {check: 'lint-js', reason: 'command has no {files} token; runs on the whole project'}
  ]);

  output = runConfiguredStatic({
    root: repo.root,
    changes,
    checks: check,
    spawn: () => ({error: Object.assign(new Error('not found'), {code: 'ENOENT'}), status: null, stdout: '', stderr: ''})
  });
  assert.equal(output.status, 'missing-tool');
  assert.match(output.reason, /Cannot run tool/);

  output = runConfiguredStatic({
    root: repo.root,
    changes,
    checks: check,
    spawn: () => ({status: 1, stdout: '', stderr: 'unexpected output without a location\n'})
  });
  assert.equal(output.status, 'parser-failure');
  assert.equal(output.incomplete.length, 1);
  assert.equal(output.incomplete[0].outcome, 'parser-failure');
  assert.equal(output.incomplete[0].check, 'lint-js');

  output = runConfiguredStatic({
    root: repo.root,
    changes,
    checks: check,
    spawn: () => ({error: Object.assign(new Error('timed out'), {code: 'ETIMEDOUT'}), status: null, stdout: '', stderr: ''})
  });
  assert.equal(output.status, 'incomplete');
  assert.match(output.incomplete[0].detail, /timed out/);

  let called = false;
  output = runConfiguredStatic({
    root: repo.root,
    changes: [{status: 'M', path: 'src/missing.js'}],
    checks: check,
    spawn: () => {
      called = true;
      return {status: 0, stdout: '', stderr: ''};
    }
  });
  assert.equal(called, false);
  assert.equal(output.status, 'incomplete');
  assert.equal(output.incomplete[0].path, 'src/missing.js');
  assert.equal(output.incomplete[0].detail, 'file is missing');
});

test('location-line findings normalize paths and keep message detail', (t) => {
  const repo = makeRepo(t);
  const absolute = path.join(repo.root, 'src', 'a.js').replace(/\\/g, '/');
  const output = [
    'noise line',
    'src\\a.js:2:3: bad thing',
    `${absolute}:4: message: with colon`,
    '/outside/project.js:1:1: ignored',
    'src/b.js:0:1: ignored line'
  ].join('\n');
  assert.deepEqual(parseLocationFindings(output, {root: repo.root}), [
    {path: 'src/a.js', line: 2, column: 3, message: 'bad thing'},
    {path: 'src/a.js', line: 4, column: null, message: 'message: with colon'}
  ]);
});

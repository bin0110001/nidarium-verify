import test from 'node:test';
import assert from 'node:assert/strict';
import {makeRepo} from './helpers.js';
import {parseSyntaxFailure, runNodeSyntax} from '../../shared/scripts/impact/node-syntax.js';

test('syntax reports normalized findings for changed JavaScript files', (t) => {
  const repo = makeRepo(t, {
    'src/good.js': 'export const value = 1;\n',
    'src/bad.js': 'const x = 1;\nconsole.log(2);\n',
    'src/types.ts': 'export const typed: number = 1;\n'
  });
  repo.write({
    'src/good.js': 'export const value = 2;\n',
    'src/bad.js': 'const x = 1;\nconsole.log(;\n',
    'src/types.ts': 'export const typed: number = 2;\n'
  });
  let result = repo.run(['syntax', '--format', 'json']);
  assert.equal(result.status, 3, result.stderr || result.stdout);
  const output = JSON.parse(result.stdout);
  assert.equal(output.schema, 'nidarium-verify-static/v1');
  assert.equal(output.provider.id, 'node-syntax');
  assert.equal(output.provider.category, 'static');
  assert.equal(output.status, 'findings');
  assert.deepEqual(output.checked, ['src/bad.js', 'src/good.js']);
  assert.deepEqual(output.unsupported, ['src/types.ts']);
  assert.equal(output.findings.length, 1);
  const finding = output.findings[0];
  assert.equal(finding.provider, 'node-syntax');
  assert.equal(finding.rule, 'syntax-error');
  assert.equal(finding.severity, 'error');
  assert.equal(finding.path, 'src/bad.js');
  assert.equal(finding.range.start.line, 2);
  assert.equal(finding.range.start.column, 13);
  assert.equal(finding.range.end, null);
  assert.match(finding.message, /^SyntaxError: /);

  repo.git('checkout', '--', 'src/bad.js', 'src/types.ts');
  result = repo.run(['syntax', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const passed = JSON.parse(result.stdout);
  assert.equal(passed.status, 'passed');
  assert.deepEqual(passed.checked, ['src/good.js']);
  assert.deepEqual(passed.findings, []);
});

test('syntax reports unsupported scope, no files and incomplete outcomes explicitly', (t) => {
  const repo = makeRepo(t, {
    'src/good.js': 'export const value = 1;\n',
    'src/types.ts': 'export const typed: number = 1;\n',
    'docs/guide.md': '# Guide\n'
  });
  repo.write({'src/types.ts': 'export const typed: number = 2;\n'});
  let result = repo.run(['syntax', '--format', 'json']);
  assert.equal(result.status, 5, result.stderr || result.stdout);
  assert.equal(JSON.parse(result.stdout).status, 'unsupported');

  repo.git('checkout', '--', 'src/types.ts');
  repo.write({'docs/guide.md': '# Changed\n'});
  result = repo.run(['syntax', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const noFiles = JSON.parse(result.stdout);
  assert.equal(noFiles.status, 'no-files');
  assert.deepEqual(noFiles.checked, []);

  const base = {root: repo.root, changes: [{status: 'M', path: 'src/good.js'}], command: 'node'};
  let output = runNodeSyntax({
    ...base,
    spawn: () => ({error: Object.assign(new Error('not found'), {code: 'ENOENT'}), status: null, stdout: '', stderr: ''})
  });
  assert.equal(output.status, 'missing-tool');
  assert.match(output.reason, /Cannot run node/);

  output = runNodeSyntax({
    ...base,
    spawn: () => ({status: 1, stdout: '', stderr: 'unexpected output without a location\n'})
  });
  assert.equal(output.status, 'parser-failure');
  assert.equal(output.incomplete[0].outcome, 'parser-failure');

  output = runNodeSyntax({
    ...base,
    spawn: () => ({error: Object.assign(new Error('timed out'), {code: 'ETIMEDOUT'}), status: null, stdout: '', stderr: ''})
  });
  assert.equal(output.status, 'incomplete');
  assert.match(output.incomplete[0].detail, /timed out/);
});

test('syntax error text without a location is a parser failure', () => {
  assert.equal(parseSyntaxFailure('some broken output\n'), null);
  assert.deepEqual(parseSyntaxFailure('src/bad.js:2\nconsole.log(;\n            ^\n\nSyntaxError: Unexpected token \';\'\n'), {
    line: 2,
    column: 13,
    message: "SyntaxError: Unexpected token ';'"
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {makeRepo} from './helpers.js';
import {planNodeSyntax} from '../../shared/scripts/impact/node-syntax.js';
import {planConfiguredStatic} from '../../shared/scripts/impact/static-checks.js';

const markerTool = `import fs from 'node:fs';
fs.writeFileSync('ran.txt', 'yes');
process.exit(0);
`;

function planConfig() {
  return {
    version: 1,
    components: [{id: 'app', adapter: 'node', source: ['src/**'], tests: ['tests/*.test.js']}],
    static_checks: [
      {
        id: 'lint-js',
        category: 'lint',
        command: [process.execPath, 'tools/marker.mjs', '{files}'],
        files: ['src/**/*.js'],
        parser: 'location-lines'
      },
      {
        id: 'whole',
        category: 'format',
        command: [process.execPath, 'tools/marker.mjs'],
        files: ['scripts/**'],
        parser: 'location-lines'
      }
    ]
  };
}

test('syntax --plan lists changed files without running node --check', (t) => {
  const repo = makeRepo(t, {
    'src/a.js': 'export const value = 1;\n',
    'src/types.ts': 'export const typed: number = 1;\n',
    'docs/guide.md': '# Guide\n'
  });
  repo.write({
    'src/a.js': 'export const value = 2;\n',
    'src/types.ts': 'export const typed: number = 2;\n'
  });
  let result = repo.run(['syntax', '--plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  let output = JSON.parse(result.stdout);
  assert.equal(output.schema, 'nidarium-verify-static-plan/v1');
  assert.equal(output.command, 'syntax');
  assert.equal(output.mode, 'plan');
  assert.equal(output.provider.id, 'node-syntax');
  assert.equal(output.status, 'planned');
  assert.deepEqual(output.files, ['src/a.js']);
  assert.deepEqual(output.missing, []);
  assert.deepEqual(output.unsupported, ['src/types.ts']);

  const human = repo.run(['syntax', '--plan']);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /nidarium-verify syntax plan \(node-syntax\)/);
  assert.match(human.stdout, /Files: src\/a\.js/);

  repo.git('checkout', '--', 'src/a.js', 'src/types.ts');
  repo.write({'src/types.ts': 'export const typed: number = 3;\n'});
  result = repo.run(['syntax', '--plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.status, 'unsupported');
  assert.deepEqual(output.files, []);

  repo.git('checkout', '--', 'src/types.ts');
  repo.write({'docs/guide.md': '# Changed\n'});
  result = repo.run(['syntax', '--plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.status, 'no-files');

  output = planNodeSyntax({root: repo.root, changes: [{status: 'M', path: 'src/missing.js'}]});
  assert.equal(output.status, 'planned');
  assert.deepEqual(output.files, []);
  assert.deepEqual(output.missing, ['src/missing.js']);
});

test('static --plan lists checks, files and scope expansions without running commands', (t) => {
  const repo = makeRepo(t, {
    'src/app.js': 'export const value = 1;\n',
    'scripts/tool.js': 'export const tool = 1;\n',
    'docs/guide.md': '# Guide\n',
    'tools/marker.mjs': markerTool,
    'nidarium-verify.json': `${JSON.stringify(planConfig(), null, 2)}\n`
  });
  const marker = path.join(repo.root, 'ran.txt');
  repo.write({'src/app.js': 'export const value = 2;\n', 'scripts/tool.js': 'export const tool = 2;\n'});
  let result = repo.run(['static', '--plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(fs.existsSync(marker), false);
  let output = JSON.parse(result.stdout);
  assert.equal(output.schema, 'nidarium-verify-static-plan/v1');
  assert.equal(output.command, 'static');
  assert.equal(output.mode, 'plan');
  assert.equal(output.provider.id, 'configured-static');
  assert.equal(output.status, 'planned');
  assert.deepEqual(output.checks, [
    {
      id: 'lint-js',
      category: 'lint',
      command: [process.execPath, 'tools/marker.mjs', '{files}'],
      files: ['src/app.js'],
      missing: []
    },
    {
      id: 'whole',
      category: 'format',
      command: [process.execPath, 'tools/marker.mjs'],
      files: ['scripts/tool.js'],
      missing: []
    }
  ]);
  assert.deepEqual(output.scope_expansions, [
    {check: 'whole', reason: 'command has no {files} token; runs on the whole project'}
  ]);

  let human = repo.run(['static', '--plan']);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /nidarium-verify static plan \(configured-static\)/);
  assert.match(human.stdout, /Scope expansions:/);

  repo.git('checkout', '--', 'src/app.js', 'scripts/tool.js');
  repo.write({'docs/guide.md': '# Changed\n'});
  result = repo.run(['static', '--plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  output = JSON.parse(result.stdout);
  assert.equal(output.status, 'unsupported');
  assert.deepEqual(output.unsupported, ['docs/guide.md']);
  assert.deepEqual(output.checks, []);

  output = planConfiguredStatic({
    root: repo.root,
    changes: [{status: 'M', path: 'src/missing.js'}],
    checks: planConfig().static_checks
  });
  assert.equal(output.status, 'planned');
  assert.deepEqual(output.checks[0].files, []);
  assert.deepEqual(output.checks[0].missing, ['src/missing.js']);

  result = repo.run(['plan', '--plan']);
  assert.equal(result.status, 4, result.stderr || result.stdout);
  assert.match(result.stderr, /--plan is only valid for syntax and static/);
});

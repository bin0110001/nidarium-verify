import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {makeRepo} from './helpers.js';
import {sha256Text} from '../../shared/scripts/impact/util.js';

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

function staticConfig(files = ['src/**/*.js']) {
  return `${JSON.stringify({
    version: 1,
    components: [{id: 'app', adapter: 'node', source: ['src/**'], tests: ['tests/*.test.js']}],
    static_checks: [{
      id: 'lint-js',
      category: 'lint',
      command: [process.execPath, 'tools/lint.mjs', '{files}'],
      files,
      parser: 'location-lines'
    }]
  }, null, 2)}\n`;
}

test('static --staged reads configuration and file content from the staged index', (t) => {
  const initialConfig = staticConfig(['docs/**/*.js']);
  const stagedConfig = staticConfig(['src/**/*.js']);
  const repo = makeRepo(t, {
    'nidarium-verify.json': initialConfig,
    'tools/lint.mjs': lintTool,
    'src/app.js': 'export const value = 1;\n'
  });
  repo.write({
    'nidarium-verify.json': stagedConfig,
    'src/app.js': '// BAD\nexport const value = 2;\n'
  });
  repo.git('add', 'nidarium-verify.json', 'src/app.js');
  repo.write({
    'nidarium-verify.json': initialConfig,
    'src/app.js': 'export const value = 3;\n',
    'src/untracked.js': '// BAD\nexport const untracked = 1;\n'
  });
  const worktreeStatus = () => repo.git('status', '--porcelain').split('\n').filter(Boolean).join('\n');
  const statusBefore = worktreeStatus();

  const result = repo.run(['static', '--staged', '--format', 'json']);
  assert.equal(result.status, 3, result.stderr || result.stdout);
  const output = JSON.parse(result.stdout);
  assert.equal(output.status, 'findings');
  assert.equal(output.config_sha256, sha256Text(stagedConfig));
  assert.deepEqual(output.checked, ['src/app.js']);
  assert.deepEqual(output.unsupported, []);
  assert.equal(output.findings.length, 1);
  assert.equal(output.findings[0].path, 'src/app.js');
  assert.equal(output.findings[0].message, 'avoid BAD');
  assert.ok(!result.stdout.includes('nidarium-verify-staged-'), 'output does not expose the disposable snapshot path');
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/app.js'), 'utf8'), 'export const value = 3;\n');
  assert.equal(worktreeStatus(), statusBefore, 'static --staged leaves the worktree unchanged');

  const baselineFile = path.join(repo.root, '.nidarium-verify', 'baseline.json');
  fs.mkdirSync(path.dirname(baselineFile), {recursive: true});
  fs.writeFileSync(baselineFile, result.stdout, 'utf8');
  const compared = repo.run(['static', '--staged', '--baseline', '.nidarium-verify/baseline.json', '--format', 'json']);
  assert.equal(compared.status, 3, compared.stderr || compared.stdout);
  const comparison = JSON.parse(compared.stdout);
  assert.equal(comparison.baseline.status, 'compatible');
  assert.deepEqual(comparison.baseline.classifications.map((entry) => entry.classification), ['unchanged']);
});

test('static --staged plans and checks only staged changes from the snapshot', (t) => {
  const repo = makeRepo(t, {
    'nidarium-verify.json': staticConfig(),
    'tools/lint.mjs': lintTool,
    'src/app.js': 'export const value = 1;\n',
    'src/old.js': 'export const old = 1;\n'
  });
  repo.write({
    'src/app.js': 'export const value = 2;\n',
    'src/new.js': '// BAD\nexport const created = 1;\n'
  });
  repo.git('add', 'src/app.js', 'src/new.js');
  repo.git('rm', '-q', 'src/old.js');
  repo.write({'src/app.js': '// BAD\nexport const value = 3;\n'});
  repo.remove('src/new.js');

  const plan = repo.run(['static', '--staged', '--plan', '--format', 'json']);
  assert.equal(plan.status, 0, plan.stderr || plan.stdout);
  const planned = JSON.parse(plan.stdout);
  assert.equal(planned.status, 'planned');
  assert.deepEqual(planned.checks[0].files, ['src/app.js', 'src/new.js']);
  assert.deepEqual(planned.checks[0].missing, []);
  assert.deepEqual(planned.unsupported, []);

  const result = repo.run(['static', '--staged', '--format', 'json']);
  assert.equal(result.status, 3, result.stderr || result.stdout);
  const output = JSON.parse(result.stdout);
  assert.equal(output.status, 'findings');
  assert.deepEqual(output.checked, ['src/app.js', 'src/new.js']);
  assert.deepEqual(output.unsupported, []);
  assert.deepEqual(output.findings.map((finding) => finding.path), ['src/new.js']);
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/app.js'), 'utf8'), '// BAD\nexport const value = 3;\n');
});

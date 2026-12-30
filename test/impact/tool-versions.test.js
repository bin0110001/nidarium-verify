import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {versionMatches} from '../../shared/scripts/impact/toolchain.js';
import {makeRepo, nodeConfig, passingTest, writeConfig} from './helpers.js';

const FAKE_PYTHON = `const args = process.argv.slice(2);
if (args.includes('-c')) { console.log('3.12.4'); process.exit(0); }
if (args.includes('--version')) { console.log('pytest 8.3.4'); process.exit(0); }
process.exit(1);
`;

function fixture(t, extra = {}) {
  const repo = makeRepo(t, {
    'nidarium-verify.json': `${JSON.stringify(nodeConfig(), null, 2)}\n`,
    'src/util.js': 'export const value = 1;\n',
    'tests/util.test.js': passingTest('util'),
    'fake-python.js': FAKE_PYTHON,
    ...extra
  });
  return repo;
}

test('Expected tool versions match exact and dot-boundary prefix values', () => {
  assert.ok(versionMatches('v22.14.0', '22'));
  assert.ok(versionMatches('v22.14.0', '22.14'));
  assert.ok(versionMatches('v22.14.0', 'v22.14.0'));
  assert.ok(versionMatches('3.12.4', '3.12'));
  assert.ok(versionMatches('1.2.3', '1.2.3'));
  assert.ok(!versionMatches('3.120.0', '3.12'));
  assert.ok(!versionMatches('1.2.30', '1.2.3'));
  assert.ok(!versionMatches(null, '22'));
  assert.ok(!versionMatches('', '22'));
});

test('Matching expected tool versions pass doctor and runs', (t) => {
  const repo = fixture(t);
  writeConfig(repo, nodeConfig({
    execution: {python: [process.execPath, path.join(repo.root, 'fake-python.js')]},
    tool_versions: {node: String(process.version).replace(/^v/, ''), python: '3.12', pytest: '8.3'}
  }));
  repo.commit('configured tool versions');
  repo.write({'src/util.js': 'export const value = 2;\n'});

  const doctor = repo.run(['doctor', '--format', 'json']);
  assert.equal(doctor.status, 0, doctor.stderr || doctor.stdout);
  const check = JSON.parse(doctor.stdout).checks.find((entry) => entry.name === 'tool-versions');
  assert.equal(check.status, 'ok');
  assert.match(check.detail, /3 expected tool version\(s\) match/);

  const run = repo.run(['run', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr || run.stdout);
  assert.equal(JSON.parse(run.stdout).verification_status, 'passed');
});

test('Mismatched expected tool versions warn in doctor and stop runs', (t) => {
  const repo = fixture(t);
  writeConfig(repo, nodeConfig({
    execution: {python: [process.execPath, path.join(repo.root, 'fake-python.js')]},
    tool_versions: {node: '0.0.0', python: '3.11', vitest: '1.0.0'}
  }));
  repo.write({'src/util.js': 'export const value = 2;\n'});

  const doctor = repo.run(['doctor', '--format', 'json']);
  assert.equal(doctor.status, 0, doctor.stderr || doctor.stdout);
  const check = JSON.parse(doctor.stdout).checks.find((entry) => entry.name === 'tool-versions');
  assert.equal(check.status, 'warn');
  assert.match(check.detail, /node expected 0\.0\.0, resolved /);
  assert.match(check.detail, /python expected 3\.11, resolved 3\.12\.4/);
  assert.match(check.detail, /vitest expected 1\.0\.0, resolved not found \(missing\)/);

  const plan = repo.run(['plan', '--format', 'json']);
  assert.equal(plan.status, 0, plan.stderr || plan.stdout);

  const run = repo.run(['run', '--format', 'json']);
  assert.equal(run.status, 4, run.stderr || run.stdout);
  const output = `${run.stdout}${run.stderr}`;
  assert.match(output, /Expected tool versions do not match/);
  assert.match(output, /node expected 0\.0\.0/);
  assert.match(output, /python expected 3\.11, resolved 3\.12\.4/);
  assert.ok(!fs.existsSync(path.join(repo.root, '.nidarium-verify', 'evidence.json')), 'a failed version check writes no evidence');
});

test('Staged runs check expected tool versions from the staged configuration', (t) => {
  const repo = fixture(t);
  repo.write({
    'src/util.js': 'export const value = 2;\n',
    'tests/util.test.js': passingTest('util')
  });
  writeConfig(repo, nodeConfig({tool_versions: {node: '0.0.0'}}));
  repo.git('add', 'src/util.js', 'tests/util.test.js', 'nidarium-verify.json');

  const plan = repo.run(['plan', '--staged', '--format', 'json']);
  assert.equal(plan.status, 0, plan.stderr || plan.stdout);

  const run = repo.run(['run', '--staged', '--format', 'json']);
  assert.equal(run.status, 4, run.stderr || run.stdout);
  assert.match(`${run.stdout}${run.stderr}`, /Expected tool versions do not match: node expected 0\.0\.0/);
});

test('Expected versions cover custom commands, per-component tools and static checks', (t) => {
  const repo = makeRepo(t, {
    'src/util.js': 'export const value = 1;\n',
    'tests/util.test.js': passingTest('util'),
    'scripts/check.js': 'export const check = 1;\n',
    'scripts/check.test.js': '// configured command test\n',
    'tools/check.mjs': "console.log('CHECK_OK');\n",
    'tools/version.mjs': "console.log('tool 2.5.0');\n",
    'tools/unused-version.mjs': "import fs from 'node:fs';\nfs.writeFileSync('unused-probed.txt', 'yes');\nconsole.log('tool 9.0.0');\n",
    'tools/lint.mjs': "import fs from 'node:fs';\nfs.writeFileSync('lint-ran.txt', 'yes');\n"
  });
  const major = String(process.version).replace(/^v/, '').split('.')[0];
  const scopedConfig = (toolVersions) => nodeConfig({
    components: [
      {id: 'app', adapter: 'node', source: ['src/**'], tests: ['tests/*.test.js']},
      {
        id: 'cli',
        adapter: 'command',
        source: ['scripts/**'],
        tests: ['scripts/*.test.js'],
        command: [process.execPath, 'tools/check.mjs', '{tests}'],
        success_pattern: 'CHECK_OK',
        version_command: [process.execPath, 'tools/version.mjs']
      }
    ],
    static_checks: [
      {
        id: 'lint-js',
        category: 'lint',
        command: [process.execPath, 'tools/lint.mjs', '{files}'],
        version_command: [process.execPath, 'tools/version.mjs'],
        files: ['src/**/*.js'],
        parser: 'location-lines'
      },
      {
        id: 'lint-other',
        category: 'lint',
        command: [process.execPath, 'tools/lint.mjs', '{files}'],
        version_command: [process.execPath, 'tools/unused-version.mjs'],
        files: ['other/**'],
        parser: 'location-lines'
      }
    ],
    tool_versions: toolVersions
  });
  writeConfig(repo, scopedConfig({'component:app': major, 'component:cli': '2.5', 'static:lint-js': '2.5'}));
  repo.commit('qualified tool versions');
  repo.write({'src/util.js': 'export const value = 2;\n', 'scripts/check.js': 'export const check = 2;\n'});

  const doctor = repo.run(['doctor', '--format', 'json']);
  assert.equal(doctor.status, 0, doctor.stderr || doctor.stdout);
  const check = JSON.parse(doctor.stdout).checks.find((entry) => entry.name === 'tool-versions');
  assert.equal(check.status, 'ok');
  assert.match(check.detail, /3 expected tool version\(s\) match/);

  const run = repo.run(['run', '--format', 'json']);
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const evidence = JSON.parse(run.stdout);
  const cli = evidence.execution.components.find((entry) => entry.component === 'cli');
  assert.deepEqual(cli.tool, {name: 'command', version: '2.5.0', source: 'config'});

  const staticRun = repo.run(['static', '--format', 'json']);
  assert.equal(staticRun.status, 0, staticRun.stderr || staticRun.stdout);
  const staticOutput = JSON.parse(staticRun.stdout);
  assert.equal(staticOutput.status, 'passed');
  assert.deepEqual(staticOutput.tools['lint-js'], {name: 'command', version: '2.5.0', source: 'config'});
  assert.ok(!('lint-other' in staticOutput.tools), 'static run reports tools only for checks that run');
  assert.ok(!fs.existsSync(path.join(repo.root, 'unused-probed.txt')), 'static run does not probe checks that do not run');

  writeConfig(repo, scopedConfig({'component:app': '0.0.0', 'component:cli': '3.0', 'static:lint-js': '3.0'}));
  fs.rmSync(path.join(repo.root, 'lint-ran.txt'), {force: true});

  const badDoctor = repo.run(['doctor', '--format', 'json']);
  assert.equal(badDoctor.status, 0, badDoctor.stderr || badDoctor.stdout);
  const badCheck = JSON.parse(badDoctor.stdout).checks.find((entry) => entry.name === 'tool-versions');
  assert.equal(badCheck.status, 'warn');
  assert.match(badCheck.detail, /component:app expected 0\.0\.0/);
  assert.match(badCheck.detail, /component:cli expected 3\.0, resolved 2\.5\.0/);
  assert.match(badCheck.detail, /static:lint-js expected 3\.0, resolved 2\.5\.0/);

  const badRun = repo.run(['run', '--format', 'json']);
  assert.equal(badRun.status, 4, badRun.stderr || badRun.stdout);
  assert.match(`${badRun.stdout}${badRun.stderr}`, /component:cli expected 3\.0/);

  const badStatic = repo.run(['static', '--format', 'json']);
  assert.equal(badStatic.status, 4, badStatic.stderr || badStatic.stdout);
  assert.match(`${badStatic.stdout}${badStatic.stderr}`, /static:lint-js expected 3\.0/);
  assert.ok(!fs.existsSync(path.join(repo.root, 'lint-ran.txt')), 'a static version mismatch stops before running the check');
  const badPlan = repo.run(['static', '--plan', '--format', 'json']);
  assert.equal(badPlan.status, 0, badPlan.stderr || badPlan.stdout);

  writeConfig(repo, nodeConfig({
    components: [{
      id: 'backend',
      adapter: 'pytest',
      source: ['app/**'],
      tests: ['tests/test_*.py'],
      command: ['python', 'tools/fake_pytest.py', '{tests}'],
      version_command: [process.execPath, 'tools/version.mjs']
    }],
    tool_versions: {'component:backend': '2.5'}
  }));
  const overrideDoctor = repo.run(['doctor', '--format', 'json']);
  assert.equal(overrideDoctor.status, 0, overrideDoctor.stderr || overrideDoctor.stdout);
  assert.equal(JSON.parse(overrideDoctor.stdout).checks.find((entry) => entry.name === 'tool-versions').status, 'ok');
});

test('static --plan does not run tool version probes or report tools', (t) => {
  const repo = makeRepo(t, {
    'src/app.js': 'export const value = 1;\n',
    'tools/lint.mjs': "console.log('lint ran');\n",
    'tools/version.mjs': "import fs from 'node:fs';\nfs.writeFileSync('version-probed.txt', 'yes');\nconsole.log('tool 2.5.0');\n",
    'nidarium-verify.json': `${JSON.stringify(nodeConfig({
      static_checks: [{
        id: 'lint-js',
        category: 'lint',
        command: [process.execPath, 'tools/lint.mjs', '{files}'],
        version_command: [process.execPath, 'tools/version.mjs'],
        files: ['src/**/*.js'],
        parser: 'location-lines'
      }],
      tool_versions: {'static:lint-js': '2.5'}
    }), null, 2)}\n`
  });
  repo.write({'src/app.js': 'export const value = 2;\n'});
  const plan = repo.run(['static', '--plan', '--format', 'json']);
  assert.equal(plan.status, 0, plan.stderr || plan.stdout);
  const output = JSON.parse(plan.stdout);
  assert.equal(output.status, 'planned');
  assert.ok(!('tools' in output), 'static --plan has no tools mapping');
  assert.ok(!fs.existsSync(path.join(repo.root, 'version-probed.txt')), 'static --plan runs no version probe');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {config, makeRepo} from './helpers.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

const fakeDotnet = `const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const index = args.indexOf('--results-directory');
const directory = args[index + 1];
fs.mkdirSync(directory, {recursive: true});
const outcome = process.env.FAKE_DOTNET_OUTCOME || 'Passed';
fs.writeFileSync(path.join(directory, 'report.trx'), '<?xml version="1.0" encoding="utf-8"?><TestRun><Results><UnitTestResult testName="Test1" outcome="' + outcome + '" /></Results></TestRun>');
process.exit(outcome === 'Passed' ? 0 : 1);
`;

const files = {
  'tools/fake-dotnet.js': fakeDotnet,
  'src/Calculator.cs': 'namespace Fixture;\npublic static class Calculator { public static int Add(int a, int b) => a + b; }\n',
  'tests/CalculatorTests.cs': 'namespace Fixture;\npublic class CalculatorTests { }\n'
};

function dotnetConfig(extra = {}) {
  return config([
    {id: 'app', adapter: 'dotnet', source: ['src/**'], tests: ['tests/**/*.cs'], project: 'Fixture.csproj'}
  ], {execution: {dotnet: [process.execPath, 'tools/fake-dotnet.js']}, ...extra});
}

test('The dotnet adapter reads TRX outcomes from a passing run', (t) => {
  const repo = makeRepo(t, {
    ...files,
    'nidarium-verify.json': `${JSON.stringify(dotnetConfig(), null, 2)}\n`
  });
  repo.write({'src/Calculator.cs': '// Calculator helpers.\nnamespace Fixture;\npublic static class Calculator { public static int Add(int a, int b) => a + b; }\n'});
  const result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.execution.components[0].adapter, 'dotnet');
  assert.equal(evidence.execution.components[0].counts.passed, 1);
  assert.equal(evidence.execution.components[0].runs[0].exit_code, 0);
});

test('The dotnet adapter reports failed TRX outcomes', (t) => {
  const repo = makeRepo(t, {
    ...files,
    'nidarium-verify.json': `${JSON.stringify(dotnetConfig(), null, 2)}\n`
  });
  repo.write({'src/Calculator.cs': '// Calculator helpers.\nnamespace Fixture;\npublic static class Calculator { public static int Add(int a, int b) => a + b; }\n'});
  const result = repo.run(['run', '--format', 'json'], {env: {FAKE_DOTNET_OUTCOME: 'Failed'}});
  assert.equal(result.status, 3, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'failed');
  assert.equal(evidence.execution.components[0].counts.failed, 1);
});

test('A missing dotnet command reports incomplete execution', (t) => {
  const repo = makeRepo(t, {
    ...files,
    'nidarium-verify.json': `${JSON.stringify(dotnetConfig({execution: {dotnet: ['definitely-missing-dotnet-command']}}), null, 2)}\n`
  });
  repo.write({'src/Calculator.cs': '// Calculator helpers.\nnamespace Fixture;\npublic static class Calculator { public static int Add(int a, int b) => a + b; }\n'});
  const result = repo.run(['run', '--format', 'json']);
  assert.equal(result.status, 5, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'incomplete');
  assert.match(evidence.execution.components[0].reason, /dotnet command was not found/);
});

test('The dotnet adapter passes against a real installed SDK', (t) => {
  const probe = spawnSync(process.env.NIDARIUM_VERIFY_DOTNET || 'dotnet', ['--version'], {encoding: 'utf8', timeout: 60000});
  if (probe.status !== 0) {
    return t.skip('real .NET SDK is not available (dotnet --version did not run); install the .NET SDK or set NIDARIUM_VERIFY_DOTNET');
  }
  const major = Number(String(probe.stdout).trim().split('.')[0]);
  const framework = `net${Number.isSafeInteger(major) && major > 0 ? major : 8}.0`;
  const project = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>${framework}</TargetFramework>
    <IsPackable>false</IsPackable>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />
    <PackageReference Include="xunit" Version="2.9.3" />
    <PackageReference Include="xunit.runner.visualstudio" Version="3.1.4" />
  </ItemGroup>
</Project>
`;
  const component = {id: 'app', adapter: 'dotnet', source: ['src/**'], tests: ['tests/**/*.cs'], project: 'Fixture.csproj'};
  const repo = makeRepo(t, {
    'Fixture.csproj': project,
    '.gitignore': 'bin/\nobj/\n',
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`,
    'src/Calculator.cs': 'namespace Fixture;\npublic static class Calculator { public static int Add(int a, int b) => a + b; }\n',
    'tests/CalculatorTests.cs': 'using Xunit;\nnamespace Fixture;\npublic class CalculatorTests {\n    [Fact]\n    public void Adds() { Assert.Equal(2, Calculator.Add(1, 1)); }\n}\n'
  });
  repo.write({'src/Calculator.cs': '// Calculator helpers.\nnamespace Fixture;\npublic static class Calculator { public static int Add(int a, int b) => a + b; }\n'});
  const result = repo.run(['run', '--working-tree', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verification_status, 'passed');
  assert.equal(evidence.execution.components[0].adapter, 'dotnet');
  assert.equal(evidence.execution.components[0].counts.passed, 1);
  assert.equal(evidence.execution.components[0].runs[0].exit_code, 0);
});

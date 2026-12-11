import test from 'node:test';
import assert from 'node:assert/strict';
import {config, makeRepo} from './helpers.js';

const project = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="Lib/Lib.csproj" />
  </ItemGroup>
</Project>
`;

const library = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
</Project>
`;

function fixtureRepo(t) {
  const component = {
    id: 'app',
    adapter: 'dotnet',
    source: ['src/**'],
    tests: ['tests/**/*.cs'],
    project: 'Fixture.csproj'
  };
  return makeRepo(t, {
    'Fixture.csproj': project,
    'Lib/Lib.csproj': library,
    'Lib/Rates.cs': 'namespace Shop.Rates;\npublic class Rates { }\n',
    'src/Pricing.cs': 'namespace Shop;\npublic class Pricing { }\n',
    'src/Inventory.cs': 'namespace Shop;\npublic class Inventory { }\n',
    'src/Catalog.cs': 'namespace Shop.Catalog;\npublic class Catalog { }\n',
    'src/MathTools.cs': 'namespace Shop.Tools;\npublic static class MathTools { public static int Double(int value) => value * 2; }\n',
    'tests/PricingTests.cs': 'using Shop;\nnamespace Tests;\npublic class PricingTests { private Pricing pricing; }\n',
    'tests/InventoryTests.cs': 'namespace Shop;\npublic class InventoryTests { private Inventory item; }\n',
    'tests/RateTests.cs': 'using Shop.Rates;\nnamespace Tests;\npublic class RateTests { private Rates rates; }\n',
    'tests/CatalogTests.cs': 'namespace Other;\npublic class CatalogTests { private Shop.Catalog.Catalog catalog; }\n',
    'tests/StaticTests.cs': 'using static Shop.Tools.MathTools;\nnamespace Tests;\npublic class StaticTests { public int Run() => Double(2); }\n',
    'tests/AliasTests.cs': 'using T = Shop.Tools.MathTools;\nnamespace Tests;\npublic class AliasTests { private T tool; }\n',
    'tests/UnrelatedTests.cs': 'namespace Other;\npublic class UnrelatedTests { }\n',
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`
  });
}

function selected(repo) {
  const result = repo.run(['plan', '--format', 'json']);
  assert.equal(result.status, 0, result.stdout || result.stderr);
  const plan = JSON.parse(result.stdout);
  return plan.selection;
}

test('A changed C# source selects only tests that use its namespace and type', (t) => {
  const repo = fixtureRepo(t);
  repo.write({'src/Pricing.cs': '// Pricing helpers.\nnamespace Shop;\npublic class Pricing { }\n'});
  const selection = selected(repo);
  assert.deepEqual(selection.tests.map((entry) => entry.path), ['tests/PricingTests.cs']);
  assert.deepEqual(selection.fallbacks, []);

  repo.git('checkout', '--', 'src/Pricing.cs');
  repo.write({'src/Inventory.cs': '// Inventory helpers.\nnamespace Shop;\npublic class Inventory { }\n'});
  const sameNamespace = selected(repo);
  assert.deepEqual(sameNamespace.tests.map((entry) => entry.path), ['tests/InventoryTests.cs']);
  assert.deepEqual(sameNamespace.fallbacks, []);
});

test('Backslash project paths resolve for csproj and sln references', (t) => {
  const component = {
    id: 'app',
    adapter: 'dotnet',
    source: ['src/**'],
    tests: ['tests/**/*.cs'],
    project: 'Fixture.csproj'
  };
  const csproj = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="Lib\\Lib.csproj" />
  </ItemGroup>
</Project>
`;
  const shared = {
    'Lib/Lib.csproj': library,
    'Lib/Rates.cs': 'namespace Shop.Rates;\npublic class Rates { }\n',
    'src/Pricing.cs': 'namespace Shop;\npublic class Pricing { }\n',
    'tests/RateTests.cs': 'using Shop.Rates;\nnamespace Tests;\npublic class RateTests { private Rates rates; }\n',
    'tests/PricingTests.cs': 'using Shop;\nnamespace Tests;\npublic class PricingTests { private Pricing pricing; }\n'
  };
  const csprojRepo = makeRepo(t, {
    ...shared,
    'Fixture.csproj': csproj,
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`
  });
  csprojRepo.write({'Lib/Rates.cs': '// Rate helpers.\nnamespace Shop.Rates;\npublic class Rates { }\n'});
  const csprojSelection = selected(csprojRepo);
  assert.deepEqual(csprojSelection.tests.map((entry) => entry.path), ['tests/RateTests.cs']);
  assert.deepEqual(csprojSelection.fallbacks, []);

  const sln = `Microsoft Visual Studio Solution File, Format Version 12.00
Project("{9A19103F-16F7-4668-BE54-9A1E7A4F7556}") = "App", "App\\App.csproj", "{11111111-1111-1111-1111-111111111111}"
Project("{9A19103F-16F7-4668-BE54-9A1E7A4F7556}") = "Lib", "Lib\\Lib.csproj", "{22222222-2222-2222-2222-222222222222}"
EndProject
`;
  const slnComponent = {...component, project: 'Fixture.sln'};
  const slnRepo = makeRepo(t, {
    ...shared,
    'Fixture.sln': sln,
    'App/App.csproj': library,
    'nidarium-verify.json': `${JSON.stringify(config([slnComponent]), null, 2)}\n`
  });
  slnRepo.write({'Lib/Rates.cs': '// Rate helpers.\nnamespace Shop.Rates;\npublic class Rates { }\n'});
  const slnSelection = selected(slnRepo);
  assert.deepEqual(slnSelection.tests.map((entry) => entry.path), ['tests/RateTests.cs']);
  assert.deepEqual(slnSelection.fallbacks, []);
});

test('A changed C# source selects tests that use a fully-qualified type name', (t) => {
  const repo = fixtureRepo(t);
  repo.write({'src/Catalog.cs': '// Catalog helpers.\nnamespace Shop.Catalog;\npublic class Catalog { }\n'});
  const selection = selected(repo);
  assert.deepEqual(selection.tests.map((entry) => entry.path), ['tests/CatalogTests.cs']);
  assert.deepEqual(selection.fallbacks, []);
});

test('A changed C# source selects tests that use it through using static or an alias', (t) => {
  const repo = fixtureRepo(t);
  repo.write({'src/MathTools.cs': '// Math helpers.\nnamespace Shop.Tools;\npublic static class MathTools { public static int Double(int value) => value * 2; }\n'});
  const selection = selected(repo);
  assert.deepEqual(selection.tests.map((entry) => entry.path), ['tests/AliasTests.cs', 'tests/StaticTests.cs']);
  assert.deepEqual(selection.fallbacks, []);
});

test('A chained ProjectReference maps a transitive source change to its tests', (t) => {
  const component = {
    id: 'app',
    adapter: 'dotnet',
    source: ['src/**'],
    tests: ['tests/**/*.cs'],
    project: 'Fixture.csproj'
  };
  const chain = `
  <ItemGroup>
    <ProjectReference Include="../Core/Core.csproj" />
  </ItemGroup>`;
  const repo = makeRepo(t, {
    'Fixture.csproj': project,
    'Lib/Lib.csproj': `<Project Sdk="Microsoft.NET.Sdk">${chain}
</Project>\n`,
    'Core/Core.csproj': library,
    'Core/Levels.cs': 'namespace Shop.Core;\npublic class Levels { }\n',
    'src/App.cs': 'namespace Shop;\npublic class App { }\n',
    'tests/LevelTests.cs': 'using Shop.Core;\nnamespace Tests;\npublic class LevelTests { private Levels levels; }\n',
    'nidarium-verify.json': `${JSON.stringify(config([component]), null, 2)}\n`
  });
  repo.write({'Core/Levels.cs': '// Level helpers.\nnamespace Shop.Core;\npublic class Levels { }\n'});
  const selection = selected(repo);
  assert.deepEqual(selection.tests.map((entry) => entry.path), ['tests/LevelTests.cs']);
  assert.deepEqual(selection.fallbacks, []);
});

test('A changed referenced project source selects only tests that use it', (t) => {
  const repo = fixtureRepo(t);
  repo.write({'Lib/Rates.cs': '// Rate helpers.\nnamespace Shop.Rates;\npublic class Rates { }\n'});
  const selection = selected(repo);
  assert.deepEqual(selection.tests.map((entry) => entry.path), ['tests/RateTests.cs']);
  assert.deepEqual(selection.fallbacks, []);
});

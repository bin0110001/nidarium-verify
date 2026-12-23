import {ConfigError} from './errors.js';

export const PROVIDER_SCHEMA = 'nidarium-verify-providers/v1';
export const STATIC_SCHEMA = 'nidarium-verify-static/v1';
export const STATIC_PLAN_SCHEMA = 'nidarium-verify-static-plan/v1';

const JS_FILES = ['*.js', '*.mjs', '*.cjs', '*.jsx', '*.ts', '*.tsx', '*.mts', '*.cts'];
const TIMEOUT = {
  precedence: ['--timeout', 'component.timeout_seconds', 'execution.timeout_seconds'],
  default_seconds: 900
};
const FALLBACK = {
  unknown_dependency: 'component',
  no_dependents: 'component',
  deleted_or_renamed: 'component',
  shared_fixture: 'owning-components-or-full-suite',
  build_or_config_change: 'full-suite',
  unmapped_file: 'full-suite',
  full_suite_trigger: 'full-suite'
};
const STATIC_FALLBACK = {
  missing_tool: 'missing-tool',
  unsupported_scope: 'unsupported',
  parser_failure: 'parser-failure',
  incomplete_scan: 'incomplete'
};
const LOCAL_STATE = ['regression_cases', 'coverage_map', 'graphify_edges'];

export const STAGED_INPUT_TOKENS = {
  snapshot: ['config', 'source', 'tests', 'graph', 'project', 'script', 'changed_files'],
  host: [
    'node_runtime',
    'node_modules',
    'browsers',
    'python',
    'pytest',
    'dotnet',
    'package_cache',
    'cargo',
    'godot',
    'executable',
    'baseline',
    ...LOCAL_STATE
  ]
};

export const CONFIGURED_STATIC_PROVIDER = {
  id: 'configured-static',
  version: 1,
  category: 'static',
  languages: [],
  files: ['*'],
  tool_commands: [],
  tool_modules: [],
  file_prerequisites: [],
  config: {required: ['category', 'command', 'files'], optional: ['parser']},
  minimum_safe_scope: 'file',
  incremental: true,
  fallback: STATIC_FALLBACK,
  timeout: {precedence: ['--timeout'], default_seconds: 30},
  result_parser: 'location-lines',
  baseline_support: true,
  staged: {
    supported: true,
    snapshot: ['config', 'changed_files'],
    host: ['executable', 'baseline']
  }
};

export const NODE_SYNTAX_PROVIDER = {
  id: 'node-syntax',
  version: 1,
  category: 'static',
  languages: ['javascript'],
  files: ['*.js', '*.mjs', '*.cjs'],
  tool_commands: ['node'],
  tool_modules: [],
  file_prerequisites: [],
  config: {required: [], optional: []},
  minimum_safe_scope: 'file',
  incremental: true,
  fallback: STATIC_FALLBACK,
  timeout: {precedence: ['--timeout'], default_seconds: 30},
  result_parser: 'node-syntax-error',
  baseline_support: true,
  staged: {
    supported: true,
    snapshot: ['changed_files'],
    host: ['node_runtime', 'baseline']
  }
};

function testProvider({
  id,
  languages,
  files,
  toolCommands = [],
  toolModules = [],
  filePrerequisites = [],
  required = [],
  optional = [],
  scope,
  incremental = true,
  parser,
  staged
}) {
  return {
    id,
    version: 1,
    category: 'test',
    languages,
    files,
    tool_commands: toolCommands,
    tool_modules: toolModules,
    file_prerequisites: filePrerequisites,
    config: {required, optional},
    minimum_safe_scope: scope,
    incremental,
    fallback: FALLBACK,
    timeout: TIMEOUT,
    result_parser: parser,
    baseline_support: false,
    staged
  };
}

// Declarations for the existing test adapters. They are built-in data only:
// reading them plans nothing and runs no command.
const PROVIDERS = [
  testProvider({
    id: 'cargo',
    languages: ['rust'],
    files: ['*.rs'],
    toolCommands: ['cargo'],
    required: ['project'],
    scope: 'component',
    incremental: false,
    parser: 'cargo-summary',
    staged: {
      supported: true,
      snapshot: ['config', 'source', 'tests', 'graph', 'project'],
      host: ['cargo', ...LOCAL_STATE]
    }
  }),
  testProvider({
    id: 'command',
    languages: [],
    files: [],
    required: ['command', 'success_pattern'],
    scope: 'component',
    parser: 'success-pattern',
    staged: {
      supported: true,
      snapshot: ['config', 'source', 'tests', 'graph', 'script'],
      host: ['executable', ...LOCAL_STATE]
    }
  }),
  CONFIGURED_STATIC_PROVIDER,
  testProvider({
    id: 'dotnet',
    languages: ['csharp'],
    files: ['*.cs'],
    toolCommands: ['dotnet'],
    required: ['project'],
    scope: 'component',
    incremental: false,
    parser: 'trx',
    staged: {
      supported: true,
      snapshot: ['config', 'source', 'tests', 'graph', 'project'],
      host: ['dotnet', 'package_cache', ...LOCAL_STATE]
    }
  }),
  testProvider({
    id: 'godot',
    languages: ['gdscript'],
    files: ['*.gd'],
    toolCommands: ['godot'],
    filePrerequisites: ['addons/gdUnit4/bin/GdUnitCmdTool.gd'],
    required: ['project'],
    scope: 'component',
    incremental: false,
    parser: 'junit',
    staged: {
      supported: true,
      snapshot: ['config', 'source', 'tests', 'graph', 'project'],
      host: ['godot', ...LOCAL_STATE]
    }
  }),
  testProvider({
    id: 'jest',
    languages: ['javascript', 'typescript'],
    files: JS_FILES,
    toolCommands: ['node'],
    filePrerequisites: ['node_modules/jest'],
    scope: 'test-file',
    parser: 'jest-json',
    staged: {
      supported: true,
      snapshot: ['config', 'source', 'tests', 'graph'],
      host: ['node_runtime', 'node_modules', ...LOCAL_STATE]
    }
  }),
  testProvider({
    id: 'node',
    languages: ['javascript', 'typescript'],
    files: JS_FILES,
    toolCommands: ['node'],
    scope: 'test-file',
    parser: 'node-tap-summary',
    staged: {
      supported: true,
      snapshot: ['config', 'source', 'tests', 'graph'],
      host: ['node_runtime', ...LOCAL_STATE]
    }
  }),
  NODE_SYNTAX_PROVIDER,
  testProvider({
    id: 'playwright',
    languages: ['javascript', 'typescript'],
    files: JS_FILES,
    toolCommands: ['node'],
    filePrerequisites: ['node_modules/@playwright/test'],
    scope: 'test-file',
    parser: 'playwright-json',
    staged: {
      supported: true,
      snapshot: ['config', 'source', 'tests', 'graph'],
      host: ['node_runtime', 'node_modules', 'browsers', ...LOCAL_STATE]
    }
  }),
  testProvider({
    id: 'pytest',
    languages: ['python'],
    files: ['*.py', '*.pyi'],
    toolCommands: ['python'],
    toolModules: ['pytest'],
    optional: ['python_roots'],
    scope: 'test-file',
    parser: 'pytest-summary',
    staged: {
      supported: true,
      snapshot: ['config', 'source', 'tests', 'graph'],
      host: ['python', 'pytest', ...LOCAL_STATE]
    }
  }),
  testProvider({
    id: 'vitest',
    languages: ['javascript', 'typescript'],
    files: JS_FILES,
    toolCommands: ['node'],
    filePrerequisites: ['node_modules/vitest'],
    scope: 'test-file',
    parser: 'vitest-json',
    staged: {
      supported: true,
      snapshot: ['config', 'source', 'tests', 'graph'],
      host: ['node_runtime', 'node_modules', ...LOCAL_STATE]
    }
  })
];

export function listProviders() {
  return structuredClone(PROVIDERS);
}

export function unsupportedStagedAdapters(adapters, providers = null) {
  const declarations = providers ?? PROVIDERS;
  return [...new Set(adapters)]
    .filter((adapter) => !declarations.some((provider) => provider.id === adapter && provider.staged?.supported === true))
    .sort();
}

// Reject selected adapters that do not declare staged support before a staged
// run starts a tool.
export function assertStagedAdapters(adapters, providers = null) {
  const unsupported = unsupportedStagedAdapters(adapters, providers);
  if (unsupported.length > 0) {
    throw new ConfigError(`Staged runs do not support adapter(s): ${unsupported.join(', ')}`);
  }
}

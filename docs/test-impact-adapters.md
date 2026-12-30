# Impact adapters

The selector is language-neutral at the file level. A component chooses an
adapter for test execution and the dependency scanner is chosen from the file
extension. Adapters are replaceable; adding a runner does not change the
selection rules or the evidence schema. Each executed component records its
resolved tool identity as `tool: {name, version, source}` in evidence. During a
staged run, project files come from the staged snapshot, but tools and
installed dependencies outside the Git index come from the worktree or host;
see [staged tools](test-impact-analysis.md#comparison-scopes).

## Provider declarations (0.39.0)

`nidarium-verify providers [--format json]` lists one declaration for each
built-in test adapter and the `node-syntax` and `configured-static` static
providers. A declaration
gives its identifier, version, category, languages, files, tool commands, tool
modules, file prerequisites, configuration schema (`required` and optional
adapter keys), minimum safe scope, incremental capability, fallback, timeout,
result parser and baseline support. The command reads built-in data only: it
needs no repository or configuration and runs no command. `syntax --plan` and
`static --plan` list the work for those providers without running commands.

`tool_commands` lists the executable commands. `tool_modules` lists modules
that a command must load; the Python adapter runs `python -m pytest`.
`file_prerequisites` lists repository paths that the adapter resolves under
the repository root or the project directory. For test adapters, `fallback`
lists the selector's conservative expansions: an unknown dependency, a missing
dependent or a deleted file expands to the owning component; a shared fixture
without a dependent expands to its owning components, or the full suite when no
component owns it; build or configuration changes, unmapped files and
full-suite triggers expand to the full suite. Test adapters use the precedence
`--timeout`, `component.timeout_seconds`, `execution.timeout_seconds` with a
default of 900 seconds. The `node-syntax` and `configured-static` static
providers declare `missing-tool`, `unsupported`, `parser-failure` and
`incomplete` outcomes, a `file` minimum safe scope and a 30 second `--timeout`
default. `node-syntax` uses the `node-syntax-error` parser and `configured-static`
uses `location-lines`.

These declarations cover the existing test adapters and the two static
providers. Provider-backed planning, the remaining static providers and full
baseline-aware findings are not implemented (`REQ-VIMP-014` to
`REQ-VIMP-016`). `baseline_support` is `true` for `configured-static` (`static --baseline`,
0.45.0) and `node-syntax` (`syntax --baseline`, 0.46.0), and `false` for every
other provider. `command` and `configured-static` declare no fixed languages
or tool commands because the configuration selects them; `cargo`, `dotnet`
and `godot` declare the component as the minimum safe scope because they run
the project. `node-syntax` results also record `analyzer: {id: "node",
version}`; syntax baselines require the same analyzer identity (0.47.0).

Every provider declaration has a `staged` object with `supported`,
`snapshot` and `host`. `supported` states whether the provider runs against a
snapshot of the Git index. `snapshot` lists the inputs that come from the
staged index; `host` lists the tools, installed dependencies, caches or local
state that come from the worktree or host. The token vocabulary is closed:

- `snapshot`: `config`, `source`, `tests`, `graph`, `project`, `script`,
  `changed_files`.
- `host`: `node_runtime`, `node_modules`, `browsers`, `python`, `pytest`,
  `dotnet`, `package_cache`, `cargo`, `godot`, `executable`, `baseline`.

Every configured test adapter declares `supported: true`. Test adapters list
`config`, `source`, `tests` and `graph`, plus `project` for `dotnet`, `cargo`
and `godot` or `script` for `command`. Their `host` inputs list only adapter
tools, installed dependencies and caches. Staged planning and runs do not read
worktree local selection state: regression cases, coverage map and Graphify
edges are local files in `.nidarium-verify/` and are not part of the staged
snapshot (`0.70.0`). `node-syntax` and `configured-static` also declare staged
support: `node-syntax` reads `changed_files` from the snapshot, and
`configured-static` reads `config` and `changed_files`; both read `baseline`
from the worktree.
A staged run rejects a selected adapter without staged support (exit 4) before
it starts a tool (`0.68.0`). `plan --staged` reports the selected adapters'
staged support in its `staged` block and human output, and `doctor` reports a
`staged-adapters` check (`0.69.0`). The provider output schema stays
`nidarium-verify-providers/v1`; fields added to v1, including `staged`, are
additive, and consumers must ignore unknown fields.

Each adapter records `failed_tests` for the component where its tool prints
names. Node TAP titles with the failed file from the TAP `location`, pytest
`FAILED` lines, Vitest and Jest JSON assertions, Playwright JSON specs, TRX
test names, Cargo `FAILED` lines and JUnit cases all produce names. The
command adapter reports none. A name does not change the status; counts and
exit codes still decide it.

## Implemented in the MVP

### Node.js JavaScript and TypeScript

- Extensions: `.js`, `.mjs`, `.cjs`, `.jsx`, `.ts`, `.tsx`, `.mts`, `.cts`.
- Extracts static `import ... from`, `export ... from`, `require(...)` and
  literal `import(...)`.
- Resolves only project-relative specifiers. It tries the exact path, the
  supported extensions and `index` files. Bare packages are external.
- Path aliases (`@/`, `~/`, `#`) are unresolved and cause a component fallback.
- A non-literal dynamic import or require marks the file dynamic.
- Comments and shebangs are removed before scanning; this is a lexical scan,
  not a full language parser.
- The adapter runs `node --test <files>` in chunks. Each chunk needs a complete
  TAP summary. A timeout, signal, missing or repeated counter, or a total
  inconsistent with the reported verdicts prevents a pass. A complete summary
  with a failure, cancellation or nonzero exit fails the run. An unexpected
  `not ok` entry also fails it even if the process exits zero.
- Skips and TODOs contribute to the total and have separate counts. An expected
  TODO failure consumes one reported TODO and stays out of the failed test list.
  If no TODO counter is present the adapter assumes zero. An empty chunk alongside
  a nonempty one makes the result incomplete unless a chunk failed. If all chunks
  are empty, the adapter reports `no-tests-discovered`. Hosts enforce required
  case policy separately. See the [Node outcome tests](../test/impact/node-outcomes.test.js).
- A failed test is recorded as `FILE :: title`, using the location in the TAP
  diagnostic block when it names a selected test file. `regression add` can
  then infer the file without `--test`. A location that does not name a
  selected test file, or a failure with no location, keeps its title alone
  and needs `--test`.

### Python

- Extensions: `.py`, `.pyi`.
- Dependency extraction runs a bundled standard-library script that uses
  Python's `ast` module. It records imports, relative levels, submodule aliases
  and dynamic `__import__` or `importlib.import_module` calls.
- The interpreter is selected from `NIDARIUM_VERIFY_PYTHON`, the
  `execution.python` array, `.venv` or `venv` under the repository root, then
  `python3`, `python` and `py -3`.
- Module candidates are tried under the repository root and each component's
  `python_roots` and source-glob prefixes. Missing modules keep a logical
  candidate path so deleted or renamed modules still create reverse edges.
- If Python is unavailable, every Python file is marked dynamic and its
  component expands. This is conservative, not a silent skip.
- Execution: `python -m pytest <files>` with `-p no:cacheprovider`, no color
  and quiet output, or the component's configured command. Each chunk must
  end with one recognized, timed pytest summary to pass. The adapter checks
  the full capture before shortening the displayed output. Failed cases and
  errors override a zero exit. Collection text alone, duplicate summaries,
  unsupported result categories and a mixture of empty and passing chunks
  produce incomplete evidence. Exit 5 normally means no tests discovered.
  A positive verdict count alongside exit 5 is contradictory.
- `counts.tests` sums reported verdicts across chunks, including skips,
  errors, expected failures and unexpected passes. Warnings, deselections
  and reruns do not increase that total. A missing or ambiguous summary
  yields a null total. These are summary counts, not unique test IDs. A
  teardown error can coexist with a test verdict. A passing pytest command
  does not certify that every mandatory case ran. See the
  [regression cases](../test/impact/pytest-outcomes.test.js).
- With `--staged`, pytest runs in the staged snapshot and reads the interpreter
  and pytest module from the worktree or host.
- The destination suite tests the adapter command and summary path with a
  synthetic interpreter command. A focused test runs the adapter against a
  real pytest for a passing and a failing test when the host has one. A
  real-tool staged test runs pytest on staged content when available. Both
  skip with the reason when no candidate interpreter has pytest. A local pilot on 2026-12-11 used Python
  3.15.2 and pytest 9.2.0 in a repository `.venv`. It covered a `src/`
  layout with `python_roots: [src]` and a flat layout with root modules.
  Selection found direct and transitive tests, a deleted source expanded to
  all tests, a new test selected only itself, a documentation-only change
  required no tests and a failing run reported failed. The pilot used small
  synthetic projects. A large Python repository and the
  Tomefoundry/BookGenerator pilot remain open.

### Vitest and Jest

- `init` chooses Vitest or Jest when `package.json` lists that tool in its dependencies or test script; otherwise it uses the Node adapter.
- `init` generated test globs for these adapters match only `.test.` and `.spec.` file names, so helper files in a test folder are not run.
- Extensions: the same JavaScript and TypeScript set as the Node adapter.
- Dependency extraction and selection use the Node scanner.
- Vitest runs the installed `node_modules/vitest` binary with
  `--reporter=json --outputFile` and reads the report file. With `--staged`,
  Vitest runs on staged content and resolves the binary from worktree
  `node_modules`.
- Jest runs the installed `node_modules/jest` binary with `--json
  --outputFile --runTestsByPath --ci`. With `--staged`, Jest runs on staged
  content and resolves the binary from worktree `node_modules`.
- A passing JSON report needs a successful exit, explicit success and consistent
  totals for passed, failed, pending and TODO cases. The adapter combines pending
  and TODO counts as skipped in the evidence. Summary-only reports remain
  supported. When assertion details are present they must match the totals.
- A failed assertion, failed suite or runtime error fails the chunk even at exit
  zero. Interruptions, missing tools, unreadable reports, invalid counts and a
  mix of empty and nonempty chunks prevent a pass. If every chunk is empty,
  the adapter reports `no-tests-discovered`. See the [adapter tests](../test/impact/vitest-jest.test.js).
- The adapter does not accept a configured `command`; use the command adapter
  for a custom runner.

### Playwright

- `init` does not choose this adapter; browser suites often sit beside a unit
  runner. Add a component with `adapter: playwright` and globs for the browser
  test files.
- Extensions: the same JavaScript and TypeScript set as the Node adapter.
- Dependency extraction and selection use the Node scanner.
- Playwright runs the installed `node_modules/@playwright/test` binary with
  `test --reporter=json` and reads the report file named by
  `PLAYWRIGHT_JSON_OUTPUT_NAME`. With `--staged`, Playwright runs on staged
  content, resolves the binary from worktree `node_modules` and sets
  `NODE_PATH` to that folder so a staged test file can import `@playwright/test`.
- The adapter validates all four counters in `stats`. Expected and flaky cases
  count as passed, unexpected cases as failed and skipped cases as skipped.
  Summary-only reports remain supported. When suites are present, final
  per-project verdicts must agree with the totals. Retries count once.
- Runner errors, failed specs and unexpected verdicts fail the run even at exit
  zero. Missing tools, unreadable reports, interrupted or contradictory final
  attempts and a mix of empty and nonempty chunks prevent a pass.
  [Regression tests](../test/impact/playwright.test.js) exercise these cases.
- The adapter does not install browsers. Install the browsers the suite needs
  before the first run; a missing browser is a runner failure.
- The adapter does not accept a configured `command`; use the command adapter
  for a custom runner.

### .NET

- `init` does not choose this adapter. Add a component with `adapter: dotnet`,
  `project` (the repository-relative `.csproj` or `.sln` path) and globs for
  the C# test files.
- Dependency extraction is a lexical C# scan. It records namespace
  declarations, `using` and `using static` directives, aliases and declared
  type names. A file depends on another file when it uses a declared type
  through the same namespace, an imported namespace or a fully-qualified name.
- Project references add sources. A `.csproj` `ProjectReference` chain is
  followed and a `.sln` lists its projects. The project files and their `.cs`
  files become sources, so a changed referenced source selects only the tests
  that use its types.
- The scan does not follow reflection, dependency injection, XAML, generated
  code or package references. When it finds no dependency, the component falls
  back to its full test set. Selection stays at test-file level.
- The component `project` runs as a whole. File-level selection decides
  whether the component runs; it does not filter individual test methods.
- The adapter runs `dotnet test <project> --results-directory ... --logger
  "trx;LogFileName=report.trx"`. The SDK command is `dotnet` from
  `NIDARIUM_VERIFY_DOTNET` or PATH, or the `execution.dotnet` array.
- With `--staged`, .NET runs on staged content, with the project path and
  working directory from the snapshot and the SDK command from
  `execution.dotnet`, `NIDARIUM_VERIFY_DOTNET` or PATH.
- Counts come from TRX `<UnitTestResult>` outcomes: `Passed` is passed,
  `NotExecuted` and `Inconclusive` are skipped, and any other outcome is
  failed.
- The adapter reads the VSTest TRX subset with a closed `TestRun` and
  individual results. It supports simple reports without a summary. When
  `ResultSummary` is present, it checks the run outcome and reconciles total,
  executed, passed and failed counters. VSTest may leave the summary's
  `notExecuted` counter at zero for skipped xUnit cases. The adapter derives
  the executed count from the individual outcomes.
- A failed or aborted run, run error or failure counter blocks a pass even at
  exit zero. Missing tools or reports, truncation, unknown summary outcomes
  and contradictory counts produce `incomplete` when no failure is recorded.
  Comments and CDATA do not supply verdicts. See the [TRX tests](../test/impact/dotnet.test.js).
- `dotnet test` restores packages as usual. The host needs the SDK, the
  project's package feeds and a matching target framework.
- The adapter does not accept a configured `command` or a `{tests}` token.
- A focused test runs the adapter against a real SDK when one is available and
  skips with the reason when it is not.

### Rust Cargo

- `init` does not choose this adapter. Add a component with `adapter: cargo`,
  `project` (the repository-relative `Cargo.toml`) and globs for the Rust test
  files, usually `tests/**/*.rs`.
- Dependency extraction is a lexical Rust scan. It records `mod name;`
  declarations and `use` paths, including grouped `use crate::{a, b}`, `self`,
  `super` and aliases. A path resolves to a `.rs`, `mod.rs` or `lib.rs` file.
  The crate name from `Cargo.toml` maps to its `src` directory, so an
  integration test that imports the crate selects the modules it uses.
- Macros, generated code, conditional modules, `include!` and `#[path]` are
  not followed. When no dependency is found, the component falls back to its
  full test set. Selection is test-file level; execution runs the crate or
  workspace as a whole.
- The adapter runs `cargo test --manifest-path <Cargo.toml> --no-fail-fast`.
  It finds cargo through `CARGO`, PATH or `CARGO_HOME/bin`, or uses the
  `execution.cargo` array.
- With `--staged`, Cargo runs on staged content, with the manifest path and
  working directory from the snapshot and the command from `execution.cargo`,
  `CARGO`, PATH or `CARGO_HOME/bin`. Cargo writes `Cargo.lock` and `target/`
  inside the disposable snapshot, so the worktree is not changed.
- Verify checks complete Cargo stdout before shortening the displayed log.
  Each `test result:` summary contributes passed, failed and ignored (skipped)
  counts. A reported target size must match the summary, including measured
  cases. Empty doctest targets can accompany a passing target.
- A failed case, failed summary, Cargo error on stderr or nonzero exit blocks
  success. Diagnostic text cannot supply a passing summary. Unfinished targets,
  contradictory counts and unsafe totals are incomplete. Failed names and
  displayed output are redacted. See the [Cargo tests](../test/impact/cargo.test.js).
- Cargo writes `Cargo.lock` and `target/`; add
  both to `.gitignore` so the run does not change the workspace digest.
  `doctor` warns when either path is not ignored.
- A missing cargo, missing summary or timeout is `incomplete`.
- The adapter does not accept a configured `command` or a `{tests}` token.
- A focused test runs against real cargo when it is found and skips with the
  reason when it is not.

### Godot and GdUnit4

- `init` does not choose this adapter. Add a component with `adapter: godot`,
  `project` (the repository-relative `project.godot`) and globs for the
  GDScript test files, usually `test/**/*.gd`.
- Dependency extraction is a lexical GDScript scan. It records `preload()`
  and `load()` calls with a `res://` or script-relative path, `extends` with a
  path or a name, and `class_name` declarations. A class name that another
  script extends, annotates as a type or calls a method on maps to the file
  that declares it.
- `res://` resolves below the Godot project that owns the script, so a
  project in a subdirectory keeps its own root and two projects do not mix.
  Computed paths, `@export` scene links,
  autoloads and engine classes are not followed. When no dependency is found,
  the component falls back to its full test set. Selection is test-file level;
  execution runs the selected suites in the project.
- The adapter runs Godot 4 headless with the GdUnit4 command tool:
  `godot --headless --path <project dir> -s
  res://addons/gdUnit4/bin/GdUnitCmdTool.gd --ignoreHeadlessMode -a <suite>
  -rd <report dir> -c`. The command is `godot` from `GODOT`, PATH or the
  `execution.godot` array.
- GdUnit4 writes a JUnit `results.xml`. The adapter requires one readable
  report below the run directory. It counts each case once across nested
  suites and checks declared totals against the cases. A failure or error
  in a case or suite fails the run even at exit 0 or 101. Without a failure,
  truncated reports, conflicting totals or multiple reports are `incomplete`.
- Exit codes with failing results mark the run failed. Exit 101 (orphan nodes,
  tests passed) requires a passing report. 103 (headless refused), 104 (unsupported Godot
  version) and 105 (script parse error) are `incomplete`. A missing Godot,
  missing report, failed staged project import or timeout is also `incomplete`.
- With `--staged`, Godot first runs `godot --headless --path <project dir>
  --import` in the disposable snapshot, then runs GdUnit4 on staged content.
  The project path and working directory come from the snapshot, and the
  command comes from `execution.godot`, `GODOT` or PATH. The import writes the
  `.godot/` cache inside the snapshot, so a project that ignores `.godot/`
  works without staging a generated class cache. The temporary report
  directory is also inside the snapshot, so the worktree is not changed.
- Godot 4 creates a `.godot/` cache. Add it to `.gitignore`, or the run can
  change the workspace digest. `doctor` warns when it is not ignored. The
  temporary report directory is removed after the run.
- The project must contain the GdUnit4 addon at
  `addons/gdUnit4/bin/GdUnitCmdTool.gd`; `doctor` checks this path.
- The real-tool tests run Godot with a stub command script and with the real
  GdUnit4 addon. The stub test checks the headless launch, arguments and JUnit
  parsing without the addon. The real-addon staged test reads `GDUNIT4_ADDON`,
  which points to a GdUnit4 checkout or its `addons/gdUnit4` directory. Its
  fixture ignores `.godot/` and stages no generated class cache. Both skip
  with the reason when Godot is not found. The real-addon test also skips when
  `GDUNIT4_ADDON` is missing or invalid. Run `npm run test:real-tools` to
  install the pinned tools and run these tests (see
  [real-tool test setup](#real-tool-test-setup-0660)).

### Generic command groups

Use the command adapter for integration or custom runners that have no native
adapter.

```yaml
- id: browser
  adapter: command
  source: [webapp/static/**, webapp/templates/**]
  tests: [tests/*-ui-test.js]
  command: [node, scripts/run-ui-tests.js, '{tests}']
  success_pattern: 'UI tests passed'
```

- `{tests}` expands to the selected files. Without the token the command runs
  once for the component.
- `success_pattern` is mandatory. A zero exit requires a match in either
  nonempty stdout or nonempty stderr. Verify checks each complete stream
  independently before redacting and shortening the stored log. A missing
  match, interrupted process or capture overflow is `incomplete`.
- The command is executed without a shell. Use an executable plus arguments.
- With `--staged`, the command runs in the staged snapshot with staged `{tests}`
  paths. Executables come from `PATH` or an absolute host path; a relative
  script path resolves in the snapshot, so the script must be staged. The
  snapshot has no untracked files or `node_modules`.

### Explicit mappings

Mappings are the reliable path for templates, assets, schemas, API contracts,
configuration and generated files that imports cannot reveal.

```yaml
mappings:
  - changed: [webapp/templates/**]
    include: [tests/*-ui-test.js]
    exclude: [tests/*-legacy-ui-test.js]
```

A mapping that matches no discovered test is a configuration error. A mapped
change does not also need a graph fallback.

## Real-tool test setup (0.66.0)

The real-tool tests in `test/impact/real-tools-staged.test.js`,
`test/impact/pytest-real.test.js` and `test/impact/godot.test.js` skip with a
reason when a tool is missing. `npm run test:real-tools` installs pinned tools
and runs these three files:

```sh
npm run test:real-tools
node scripts/setup-real-tools.js --dest path/to/tools -- node --test test/impact/real-tools-staged.test.js
```

The setup script installs these pinned tools:

| Tool | Pin |
| --- | --- |
| Godot | `4.8-stable` (Windows and Linux x86-64 zips) |
| GdUnit4 | `6.2.3` (tag archive) |
| pytest | `9.2.0` (in a virtual environment) |
| Vitest | `5.1.2` (in `node_modules`) |
| Jest | `30.5.2` (in `node_modules`) |
| `@playwright/test` | `1.66.0` (in `node_modules`) |

The script needs Python 3, npm and network access. It checks each archive
against a pinned SHA-512 value from the Godot release checksum file and the
GdUnit4 archive. It reuses a verified tool on later runs. The default folder is
`.nidarium-verify/real-tools`, which Git ignores; use `--dest DIR` for another
folder. The Node test tools are installed with `npm install --no-save
--package-lock=false --ignore-scripts`, so `package.json` and `package-lock.json`
do not change. The script sets `GODOT`, `GDUNIT4_ADDON` and
`NIDARIUM_VERIFY_PYTHON` for the command after `--`. Without a command, the
script prints a JSON summary that includes their paths.

The `real-tools` job in `.github/workflows/ci.yml` runs the same script and
tests on Windows and Ubuntu. CI configuration is local preparation, not
evidence that hosted CI ran. A skipped test stays a skip and is not a pass.

## Not implemented

Graphify support is a recommendation-only edge import and runtime coverage
mapping is a consumer-supplied map of tests to files; both are described in the
analysis guide and neither replaces the deterministic graph. For suites they do
not cover:

- configure those suites with the command adapter;
- add explicit mappings for cross-language or asset dependencies;
- use `--mode full` where the adapter cannot provide trustworthy selection.

Do not claim that a command adapter provides test-level or file-level mapping.
It runs the configured group and records that group's evidence.

# Impact adapters

The selector is language-neutral at the file level. A component chooses an
adapter for test execution and the dependency scanner is chosen from the file
extension. Adapters are replaceable; adding a runner does not change the
selection rules or the evidence schema.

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
- The destination suite tests the adapter command and summary path with a
  synthetic interpreter command. A focused test runs the adapter against a
  real pytest for a passing and a failing test when the host has one, and
  skips with the reason when no candidate interpreter has pytest. A local pilot on 2026-12-11 used Python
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
  `--reporter=json --outputFile` and reads the report file.
- Jest runs the installed `node_modules/jest` binary with `--json
  --outputFile --runTestsByPath --ci`.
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
  `PLAYWRIGHT_JSON_OUTPUT_NAME`.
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
  missing report or timeout is also `incomplete`.
- Godot 4 creates a `.godot/` cache. Add it to `.gitignore`, or the run can
  change the workspace digest. `doctor` warns when it is not ignored. The
  temporary report directory is removed after the run.
- The project must contain the GdUnit4 addon at
  `addons/gdUnit4/bin/GdUnitCmdTool.gd`; `doctor` checks this path.
- The real-tool test runs Godot with a stub command script in a disposable
  project. It checks the headless launch, arguments and JUnit parsing, not the
  GdUnit4 addon itself. It skips with the reason when Godot is not found.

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

## Not implemented

Graphify-backed dependency providers and runtime coverage mapping remain
subsequent work. Until then:

- configure those suites with the command adapter;
- add explicit mappings for cross-language or asset dependencies;
- use `--mode full` where the adapter cannot provide trustworthy selection.

Do not claim that a command adapter provides test-level or file-level mapping.
It runs the configured group and records that group's evidence.

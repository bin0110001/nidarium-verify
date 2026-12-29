# P0 reconciliation: test impact analysis and local verification

Date: 2026-12-10. Scope: the first standalone MVP. This is a working record,
not a requirement acceptance or a production authorization. Per-requirement
state and open gaps are in [requirement status](requirements-status.md).

## Existing material found

| Source | What exists | Disposition |
| --- | --- | --- |
| Nidarium Verify `command-check/v1`, `command-check/v2`, `node-tap-summary` | Bounded command probe, required TAP cases and complete TAP summary parsing | Reused for execution and trust checks |
| Nidarium Verify `git-scan/v1` | Tracked-file and history secret scanning | Not change detection; left unchanged |
| Nidarium Verify `tool-discovery/v1` | Cargo discovery | Not test selection; left unchanged |
| Nidarium Verify `json-worker/v1`, `release-sbom`, `postgres-fixture` | Bounded subprocess, SBOM and fixture helpers | Not needed for the MVP |
| Nidarium `scripts/verify-local.js` | Full local verification: disposable PostgreSQL, full Node suite, StrictDoc, Podman, static and toolchain checks | Baseline behavior; no selective path existed |
| Nidarium `npm test` and `.github/workflows/ci.yml` | Full Node suites on Ubuntu and Windows plus brand, Rust and container jobs | Retained; replacement not approved |
| Nidarium code intelligence | `REQ-GRAPH-027` (accepted, deferred from release) says graph-derived impact and test selection are recommendations and never skip a required regression check. Incoming Graphify `GI-027` proposes test selection from graph dependencies | Kept as an optional future provider; deterministic selection is independent of Graphify |
| Ecosystem extraction plan | Verify owns test/check execution, normalization, evidence and history; Nidarium owns release and repair policy | Followed. The engine lives in Verify; no release policy moved |
| Nidarium quality requirements | `REQ-QA-003`, `REQ-QA-008` proposed and release-deferred; `REQ-CI-009` proposed | No acceptance changed |

## Implemented in this MVP

- Git scopes: working tree (staged, unstaged, untracked), delivery merge base
  plus working tree, and incremental snapshot.
- Add, modify, delete and rename detection; path normalization; missing history
  and merge-base errors; multi-component repositories.
- Selection union: changed tests, mappings, direct and transitive reverse
  dependencies, naming conventions, mandatory smoke, component triggers and
  full-suite triggers.
- Cycle-safe traversal, component expansion for deletions and renames, dynamic
  and unresolved fallback scoped to the changed file or a selected test, and
  shared fixture handling. An unrelated dynamic file does not expand every
  change.
- Machine-readable reason for every selected test and every fallback.
- Versioned configuration with strict validation; malformed input fails.
- Node/TypeScript and Python AST dependency scanners, a lexical C# scanner
  with project references, and test adapters for Node, pytest, Vitest, Jest,
  Playwright, .NET, Rust Cargo, Godot/GdUnit and configured commands.
- Recorded regression cases: `regression add|list|remove` stores a test that a
  full-suite run failed and affected selection missed. Every later affected and
  smoke selection includes it with the `regression-case` reason.
- Standalone CLI: `plan`, `run`, `explain`, `regression`, `verify-evidence`.
  `explain` uses the same selection as `plan`, including recorded regression
  cases.
- Human and JSON output, distinct exit codes, explicit full and smoke modes.
- Content-bound evidence, stale-content rejection and workspace change
  detection during execution.
- Incremental snapshots with per-file hashes; failed runs do not advance them.
- Portable agent skill.
- Synthetic regression corpus covering the requested deterministic cases.

## Partial or unverified

| Item | State |
| --- | --- |
| Pytest execution | Adapter and summary parsing tested with a synthetic interpreter command; no pytest installation on this host and no real pytest pilot |
| Status publication | Not implemented. The MVP writes local evidence; publishing a check and replacing a required check stay with the consumer |
| Nidarium pilot | Pilot 1 is recorded in the Nidarium repository. Its frozen snapshot baseline was green at 2,421 tests with 0 failures and 35 skips; a 53-file logging selection ran 341 tests in 105 s; a logging fault produced 7 failures, all selected, with 0 missed affected tests. Nidarium owns the project configuration and wrapper; Verify owns the reusable engine. |
| Tomefoundry / BookGenerator pilot | Not started |
| Other pilots | Not started |
| Five-second selection target | Not measured on pilots |
| Node dependency resolution | Lexical; relative paths only; no TypeScript path aliases |
| Python dependency resolution | Standard AST plus configured roots; no environment package graph |

> Update 2026-12-11: a local pytest pilot on small synthetic projects passed;
> see [impact adapters](test-impact-adapters.md). It used Python 3.15.2 and
> pytest 9.2.0 in a repository `.venv` for a `src/` layout and a flat layout.
> A large Python repository and the Tomefoundry/BookGenerator pilot remain
> open. The row above keeps the delivery-time state and is unchanged.

## Simplification pass (2026-12-11)

After the Pilot 1 commit, the engine was reviewed for complexity that did not
test selection or evidence. Removed:

- the baseline dependency graph and its 4,000-file cap. A deleted or renamed
  file already expands selection to its whole component, so the past graph
  could only re-derive a subset of the same tests while parsing the whole tree
  from Git on every such plan;
- evidence signing, the `authority` block and the `report-github` command. The
  package is a local selector; publishing a check is consumer policy, and an
  HMAC key in an environment variable did not create trust;
- the `--commit FROM..TO` scope. `--base` and `--incremental` cover delivery and
  repeated local work;
- `selection.unknown_impact`. The value was accepted but never used, and an
  unmapped file always expanded to the full suite;
- the parse-error map (syntax errors already mark a file dynamic), dependency
  chains in reasons (the distance still separates direct from transitive),
  unused discovery owner maps, dead helpers and the staged/unstaged copies of
  the change list.

The remaining suite passes unmodified in behavior; tests that described the
removed cases were deleted or renamed. `npm test` is the evidence for this
record.

## Adapter and regression-case update (2026-12-11)

Version 0.21.0 adds the adapters that this record first listed as deferred.
Each one has a focused test and a real-tool test that skips with a reason when
the tool is absent. Details are in [impact adapters](test-impact-adapters.md).

- Vitest and Jest: JSON report parsing; `init` chooses one from `package.json`.
- Playwright: JSON report parsing; browser suites sit beside a unit runner.
- .NET: TRX parsing, a `project` key and `doctor` checks.
- C# dependency mapping: lexical namespaces, `using`, aliases and fully
  qualified names, plus chained `ProjectReference` sources.
- Rust Cargo: `test result:` summary parsing and cargo discovery.
- Godot/GdUnit: JUnit parsing and explicit exit-code handling.
- Regression cases: a recorded full-suite failure is kept in
  `.nidarium-verify/regression-cases.json` and added to later selections.

Rust module and `use` paths now map to files, including the crate name from
`Cargo.toml`. GDScript had no dependency scanner yet, so a changed GDScript
source selected the component's full test set through the no-dependents
fallback. Version 0.23.0 adds the scanner.

## GDScript mapping (0.23.0)

- A lexical GDScript scan records `preload()` and `load()` paths, `extends`
  paths and names, and `class_name` declarations. A class name maps to the
  first file that declares it in the same project.
- `res://` resolves below the Godot project that owns the script, so two
  projects in one repository do not mix. Computed paths, `@export` scene
  links, autoloads and engine classes are not followed.
- An unresolved path keeps the no-dependents fallback. The focused tests
  check a direct preload, a `class_name` reference, a transitive edge, a
  project in a subfolder and two projects that declare the same class name.

## Baseline tool identity for configured static checks (0.75.0)

- `static --baseline FILE` now requires a configured static baseline to have a
  valid `tools` map. Each baseline finding must name a check with a recorded
  tool identity. For every check that ran in both the baseline and the current
  run, `name`, `version` and `source` must match. A missing map, invalid entry,
  missing identity or different shared-check identity is incompatible.
- An incompatible baseline reports every current finding as `indeterminate`
  and exits 5. A baseline without `tools`, such as one saved before 0.74.0, is
  incompatible until it is captured again. Syntax baselines keep their
  analyzer identity check and do not require `tools`.
- The focused test in `test/impact/baseline.test.js` saves a baseline with a
  `version_command`, changes the reported version, checks the incompatible
  result and indeterminate finding, restores the version, and checks an old
  baseline without `tools` and a changed source identity.
- Local result on 2026-12-29: focused `test/impact/baseline.test.js` passed (5 tests, 0 failed, 0 skipped). `npm test` ran 259 tests: 247 passed, 0 failed and 12 skipped. The skips were the real-tool tests that need tools absent from the worktree and the Nidarium source handoff check.
- The decision is recorded in [ADR 0002](adr-0002-baseline-tool-identity.md).

## Tool version expectations for custom scope (0.74.0)

- `tool_versions` now accepts `component:<id>` and `static:<id>` keys for
  configured components and static checks, in addition to standard tool names.
  Unknown referenced ids are a configuration error.
- Components and static checks accept an optional non-empty `version_command`
  list. Command components and static checks probe `<command[0]> --version` by
  default; a component or check with `version_command` probes that command
  instead. The first version-like token is recorded; failure leaves `version`
  as `null`.
- `command` component evidence records the probed executable version. Static
  run output includes a `tools` map from check id to `{name, version, source}`
  for checks that run. `static --plan` has no `tools` map and runs no version
  probes.
- `doctor`, `run`, `run --staged`, `pre-commit` and `static` check all declared
  tool versions before execution and stop with exit code 4 on a mismatch.
  `plan`, `static --plan` and `syntax` do not check expected versions.
- Focused tests cover validation of qualified keys and `version_command`,
  custom command evidence, static run `tools` output, matching and mismatched
  expectations, `static` stopping before a check runs, a `pytest` command
  override with `version_command`, and `static --plan` running no version
  probes with no `tools` mapping.
- Local result on 2026-12-23: focused `tool-versions`, `static-checks` and
  `static-plan` tests passed (12 tests, 0 failed, 0 skipped). `npm test` ran
  258 tests: 246 passed, 0 failed and 12 skipped. The skips were the real-tool
  tests that need tools absent from the worktree and the Nidarium source
  handoff check.

## Expected tool versions (0.73.0)

- Configuration now accepts an optional `tool_versions` mapping for `node`,
  `python`, `pytest`, `vitest`, `jest`, `playwright`, `dotnet`, `cargo` and
  `godot`. Values must be non-empty strings. Version matching ignores a leading
  `v` and accepts an exact match or a prefix at a dot boundary.
- `doctor` reports a `tool-versions` check. It is `ok` when all declared tools
  match and warns with expected and resolved values when a tool differs or is
  missing.
- `run`, `run --staged` and `pre-commit` check every declared tool before
  execution and stop with exit code 4 on a mismatch. They run no tests and
  write no evidence. `plan` does not check expected versions. Staged runs use
  the staged configuration.
- Focused tests in `test/impact/tool-versions.test.js` cover version matching,
  passing doctor and run checks with fake Python and pytest tools, mismatch
  warnings and run failure, and staged configuration checks. `config.test.js`
  covers validation of `tool_versions`.
- Local result on 2026-12-23: focused `tool-versions` and `config` tests passed
  (9 tests, 0 failed, 0 skipped). The first `npm test` run reported 1 failure
  that was not captured; two later `npm test` runs passed with 256 tests, 244
  passed, 0 failed and 12 skipped. The skips were the real-tool tests that need
  tools absent from the worktree and the Nidarium source handoff check.

## Tool drift for all evidence (0.72.0)

- Tool drift checks now cover both `.nidarium-verify/evidence.json` and
  `.nidarium-verify/evidence-staged.json`. `doctor` reports one combined
  `tool-drift` line and warns when any recorded tool or the Python toolchain
  differs. `verify-evidence --strict-tools` accepts any evidence and fails with
  exit code 6 on the same drift. Default `verify-evidence` still does not
  compare tools.
- Component tool identity compares `name`, `version` and `source`. The Python
  toolchain compares availability, version and source. A recorded component
  that is absent from the current configuration is reported as drift.
- For staged evidence, tool drift resolves the configuration from the staged
  snapshot when the worktree configuration is absent. The staged configuration
  is preferred for staged evidence, so an unstaged configuration edit does not
  change the tool comparison.
- Focused tests in `test/impact/staged-run.test.js` cover working-tree evidence,
  source drift, Python toolchain drift and a removed component. A focused
  assertion in `test/impact/staged-source.test.js` covers `--strict-tools` with
  no worktree configuration.
- Local result on 2026-12-23: focused `staged-run`, `staged-source` and `cli`
  tests passed (28 tests, 0 failed, 0 skipped). `npm test` ran 252 tests: 240
  passed, 0 failed and 12 skipped. The skips were the real-tool tests that need
  tools absent from the worktree and the Nidarium source handoff check.

## Staged tool drift (0.71.0)

- `doctor` compares the resolved worktree tool name and version for each
  component recorded in `.nidarium-verify/evidence-staged.json` with the tool
  recorded in that evidence. It reports `ok` for `tool-drift` when they match
  and warns when they differ. Components absent from the current configuration
  are skipped.
- `verify-evidence --strict-tools` rejects staged evidence with exit code 6
  when the same comparison finds drift, and rejects non-staged evidence or a
  missing selection configuration. The default `verify-evidence` check still
  compares only content and configuration, not tools.
- The focused test in `test/impact/staged-run.test.js` runs a staged Node test,
  confirms matching tools pass the strict check and show an `ok` doctor line,
  then changes the recorded tool version. It confirms `doctor` warns with
  `tool-drift`, `--strict-tools` rejects the evidence, and default
  `verify-evidence` stays valid.
- Local result on 2026-12-23: focused `staged-run` and `cli` tests passed (22
  tests, 0 failed, 0 skipped). `npm test` ran 251 tests: 239 passed, 0 failed
  and 12 skipped. The skips were the real-tool tests that need tools absent
  from the worktree and the Nidarium source handoff check.

## Staged local selection state (0.70.0)

- Staged planning and runs (`plan --staged`, `run --staged`, `pre-commit`) no
  longer read worktree local selection state: regression cases, coverage map
  and Graphify edges are ignored. Working-tree, delivery and incremental scopes
  still read them.
- A staged plan and its evidence add a selection note that says local selection
  state was ignored. Plan `coverage_map` and `graphify` are `null` for staged
  scope.
- Provider staged declarations now list only tools, dependencies and caches as
  host inputs; the local state tokens are removed from the closed vocabulary.
  Static baseline files still come from the worktree.
- The focused test in `test/impact/staged-source.test.js` writes all three local
  state files that select another test, confirms the working-tree plan selects
  that test, and confirms staged plan and run select only the staged change and
  note the ignored state.
- Local result on 2026-12-23: focused provider, CLI, staged-source and
  staged-run tests passed (32 tests, 0 failed, 0 skipped). `npm test` ran 250
  tests: 238 passed, 0 failed and 12 skipped. The skips were the real-tool tests
  that need tools absent from the worktree and the Nidarium source handoff
  check.

## Staged capability contract gaps (0.69.0)

- The staged token vocabulary is closed and exported as `STAGED_INPUT_TOKENS`
  from the providers module. `snapshot` tokens are `config`, `source`, `tests`,
  `graph`, `project`, `script` and `changed_files`; `host` tokens are
  `node_runtime`, `node_modules`, `browsers`, `python`, `pytest`, `dotnet`,
  `package_cache`, `cargo`, `godot`, `executable`, `baseline`,
  `regression_cases`, `coverage_map` and `graphify_edges`. Cargo uses `project`
  (not a separate `manifest` token), consistent with its `project`
  configuration key. The focused test rejects unknown tokens and checks that
  the adapter guide lists every token.
- Every test adapter declares the local selection state host inputs
  `regression_cases`, `coverage_map` and `graphify_edges`. Those files still
  come from worktree `.nidarium-verify/` state during staged planning and runs.
- The provider output schema stays `nidarium-verify-providers/v1`. Added
  fields, including `staged`, are additive; consumers must ignore unknown
  fields.
- `plan --staged` includes `staged: {supported, unsupported_adapters}` and
  prints a human warning when a selected adapter lacks staged support. `doctor`
  adds a `staged-adapters` check that warns when a configured adapter lacks
  staged support. `run --staged` and `pre-commit` still reject selected
  unsupported adapters with exit 4 before starting a tool.
- The focused plan and doctor test injects a provider declaration with
  `supported: false` to exercise the warning path; the helpers accept a
  provider list for that test.
- Local result on 2026-12-23: focused provider, CLI, onboarding and
  staged-source tests passed (40 tests, 0 failed, 0 skipped). `npm test` ran
  249 tests: 237 passed, 0 failed and 12 skipped. The skips were the real-tool
  tests that need tools absent from the worktree and the Nidarium source
  handoff check.

## Staged adapter capability contract (0.68.0)

- `nidarium-verify providers` now reports a `staged` declaration for every
  provider: `{supported, snapshot, host}`. `supported` states staged support;
  `snapshot` lists inputs that come from the staged Git index snapshot; `host`
  lists tools, installed dependencies, caches or local state that come from the
  worktree or host. The contract is described in
  [impact adapters](test-impact-adapters.md).
- Every configured test adapter declares staged support. Static providers
  declare staged support for `syntax --staged` and `static --staged`.
- A staged run rejects a selected adapter that does not declare staged support
  with exit 4 before it starts a tool. The focused test in
  `test/impact/providers.test.js` checks that every configured adapter has a
  declared staged capability and that the rejection helper reports an
  undeclared adapter.
- Local result on 2026-12-22: focused provider and staged adapter tests passed
  (33 tests, 0 failed, 0 skipped). `npm test` ran 246 tests: 234 passed, 0
  failed and 12 skipped. The skips were the real-tool tests that need tools
  absent from the worktree and the Nidarium source handoff check.

## Staged tool identity (0.67.0)

- `run --staged` and `pre-commit` record each executed component's resolved tool
  identity as `execution.components[].tool` with `name`, `version` and `source`.
  `source` is `runtime`, `worktree`, `environment`, `config`, `host` or
  `missing`. The version comes from the installed manifest for Node tools,
  `python -m pytest --version` for the default pytest command, or
  `<tool> --version` for a single-executable .NET, Cargo or Godot command. It
  is `null` when the version cannot be probed safely, such as a configured
  command array. `toolchain.python.source` records the interpreter origin.
- The staged snapshot and digest cover only the Git index. Tools, installed
  dependencies (`node_modules`, `.venv`), package caches and build output stay
  outside the digest. A later worktree tool change changes the recorded
  identity in new evidence, and `verify-evidence` checks the staged digest and
  configuration, not tools. Cargo and .NET build output stays in the
  disposable snapshot and is rebuilt on each staged run.
- Focused staged tests assert the tool identity for every adapter. A Vitest
  test checks that changing the worktree tool version keeps the staged digest
  unchanged while the new evidence records the new version and both evidence
  files stay valid.
- Local result on 2026-12-22: focused staged adapter tests passed. `npm test`
  ran 245 tests: 233 passed, 0 failed and 12 skipped. The skips were the real
  Godot, Playwright, pytest, Vitest and Jest tests that need tools absent from
  the worktree, the six real-tool staged tests that need them, and the Nidarium
  source handoff check. The real-tool staged .NET and Cargo tests passed with
  their tool versions recorded. `npm run test:real-tools` installed the pinned
  tools and ran 13 tests: 13 passed, 0 failed, 0 skipped. The temporary tools
  were removed after the run.

## Pinned real-tool setup (0.66.0)

- `npm run test:real-tools` runs `scripts/setup-real-tools.js` and then the
  real-tool tests in `test/impact/real-tools-staged.test.js`,
  `test/impact/pytest-real.test.js` and `test/impact/godot.test.js`.
- Pins: Godot `4.8-stable` for Windows and Linux x86-64 (SHA-512 from the
  release checksum file), GdUnit4 `6.2.3` (tag archive, SHA-512), pytest
  `9.2.0` in a virtual environment, and Node test tools Vitest `5.1.2`, Jest
  `30.5.2` and `@playwright/test` `1.66.0` installed with `npm install --no-save
  --package-lock=false --ignore-scripts`.
- The script checks each archive, reuses a verified tool, writes to
  `.nidarium-verify/real-tools` by default, and accepts `--dest` and a command
  after `--`. It sets `GODOT`, `GDUNIT4_ADDON` and `NIDARIUM_VERIFY_PYTHON` for
  the command.
- `.github/workflows/ci.yml` adds a `real-tools` job for Windows and Ubuntu.
  This workflow change is local preparation. Hosted CI was not observed.
- Local result on 2026-12-20: `npm run test:real-tools` downloaded Godot
  `4.8-stable`, GdUnit4 `6.2.3` and pytest `9.2.0`, installed Vitest, Jest
  and Playwright into `node_modules`, and ran the three files: 13 tests, 13
  passed, 0 failed, 0 skipped. The downloaded tools were removed after the
  run.

## Staged Godot snapshot import (0.65.0)

- `run --staged` and `pre-commit` now run
  `godot --headless --path <project dir> --import` in the disposable snapshot
  before GdUnit4. The import creates the `.godot/` class cache inside the
  snapshot, so a real project that ignores `.godot/` works without staging a
  generated cache. The worktree is not changed.
- A failed, timed-out or unstartable project import is `incomplete` with the
  import command and output. Working-tree runs do not run the import step.
- The focused tests in `test/impact/godot-staged.test.js` check that the
  import runs before the configured Godot test command and that a failed
  import reports `incomplete`. The real-addon test in
  `test/impact/real-tools-staged.test.js` now stages only the addon and project
  files, with `.godot/` ignored, and does not stage a generated cache. It
  passed on 2026-12-20 with Godot 4.8.stable and GdUnit4 6.2.3, as did the
  stub-script staged test.

## Real-tool staged checks (0.64.0)

- Focused tests in `test/impact/real-tools-staged.test.js` run `run --staged`
  with real Vitest, Jest, Playwright, pytest, .NET, Cargo and Godot on staged
  content. Each test stages a fix, reverts the worktree to failing content, and
  checks that the staged run passes with snapshot-bound evidence. Each skips
  with a reason when its tool is missing.
- Node and command staged tests already use real Node: `staged-run.test.js`
  runs `node --test` and `command-staged.test.js` runs a staged Node script.
- Playwright staged runs now set `NODE_PATH` to the worktree `node_modules`
  folder, so a staged test file can require `@playwright/test` while the test
  file and source stay in the snapshot.
- Local result on 2026-12-20: Vitest, Jest, Playwright, .NET and Cargo passed;
  pytest skipped because no interpreter with pytest was found and Godot skipped
  because Godot is not installed. The tests do not report skips as passes.
- A separate test in `test/impact/real-tools-staged.test.js` runs the Godot
  staged check with the real GdUnit4 addon. It reads `GDUNIT4_ADDON`; set it to
  a GdUnit4 checkout or its `addons/gdUnit4` directory. It skips with a reason
  when Godot or the addon is unavailable. The real-addon test passed on
  2026-12-20 with Godot 4.8.stable and GdUnit4 6.2.3. At 0.64.0 the test staged
  a generated `.godot/global_script_class_cache.cfg`; 0.65.0 removes that
  workaround and the staged check imports the snapshot (see above).
- Follow-up local result on 2026-12-20: with pytest 9.2.0 in a temporary Python
  3.15 virtual environment and a portable Godot 4.8.stable Windows build in a
  temporary folder, all 7 tests then in `test/impact/real-tools-staged.test.js`
  passed, including the real pytest and Godot staged paths. The Godot test ran
  the real Godot binary with the fixture stub GdUnit script, not the GdUnit4
  addon. The existing real tests `test/impact/pytest-real.test.js` and
  `test/impact/godot.test.js` also passed (5 tests, 0 skipped). The temporary
  tools were removed after the run.

## Separate staged evidence file (0.63.0)

- `run --staged` and `pre-commit` now write
  `.nidarium-verify/evidence-staged.json` by default. Runs with other scopes
  keep writing `.nidarium-verify/evidence.json`, so a staged check no longer
  replaces delivery or working-tree evidence.
- `--report FILE` still overrides the default path for any run. `--no-report`
  still writes no evidence. History records the evidence path that was used.
- `doctor` checks both evidence files. It keeps the `stale-evidence` warning for
  `evidence.json` and adds `staged-evidence` and `stale-staged-evidence` for
  `evidence-staged.json`.
- The focused test in `test/impact/staged-run.test.js` checks that delivery
  `evidence.json` stays unchanged across `run --staged`, `pre-commit` and a
  staged `--report` run, that both files verify, and that `doctor` reports both
  files without stale warnings.

## Staged Godot/GdUnit execution (0.62.0)

- `run --staged` and `pre-commit` now run selected `godot` adapter components
  in the same disposable snapshot of the full staged index as the other test
  adapters. Configuration, the project file, source files, tests and the
  working directory come from the snapshot. The Godot command resolves from
  `execution.godot`, `GODOT` or `PATH`; the `.godot/` cache and temporary
  report directory are written inside the snapshot.
- Evidence keeps the staged snapshot binding and does not update the
  incremental snapshot. Failed test names come from the JUnit report.
- This closes staged Godot/GdUnit execution for `REQ-VIMP-018`. Staged
  execution now covers every existing test adapter.
- The focused tests in `test/impact/godot-staged.test.js` check that Godot
  runs on staged source and test files while the worktree lacks the test and
  has a different source and tool script, selects the test from a staged
  source change, binds evidence to the staged index, accepts `pre-commit`,
  fails a staged test even when the worktree passes, reports the failed test
  name, and keeps the worktree unchanged.

## Staged Cargo execution (0.61.0)

- `run --staged` and `pre-commit` now run selected `cargo` adapter components
  in the same disposable snapshot of the full staged index as the Node, pytest,
  command, Vitest, Jest, Playwright and .NET adapters. Configuration, the
  manifest path, source files and the working directory come from the
  snapshot. The Cargo command resolves from `execution.cargo`, `CARGO`, `PATH`
  or `CARGO_HOME/bin`, and the snapshot does not contain Cargo build output.
- Selected components with another adapter still fail with exit 4 after staged
  planning and before any test runs. Evidence keeps the staged snapshot binding
  and does not update the incremental snapshot. Failed test names come from
  the Cargo output. Cargo build output stays in the disposable snapshot, not
  the worktree.
- This closes staged Cargo execution for `REQ-VIMP-018`. Staged execution for
  adapters other than Node, pytest, command, Vitest, Jest, Playwright, .NET and
  Cargo remains open.
- The focused tests in `test/impact/cargo-staged.test.js` check that Cargo runs
  on staged source and test files while the worktree lacks the test and has a
  different source and tool script, selects the test from a staged source
  change, binds evidence to the staged index, accepts `pre-commit`, fails a
  staged test even when the worktree passes, reports the failed test name, and
  keeps the worktree unchanged.

## Staged .NET execution (0.60.0)

- `run --staged` and `pre-commit` now run selected `dotnet` adapter components
  in the same disposable snapshot of the full staged index as the Node, pytest,
  command, Vitest, Jest and Playwright adapters. Configuration, the project
  path, source files and the working directory come from the snapshot. The
  .NET SDK command resolves from `execution.dotnet`, `NIDARIUM_VERIFY_DOTNET`
  or `PATH`, and the snapshot does not contain installed packages or build
  output.
- Selected components with another adapter still fail with exit 4 after staged
  planning and before any test runs. Evidence keeps the staged snapshot binding
  and does not update the incremental snapshot. Failed test names come from the
  TRX report.
- This closes staged .NET execution for `REQ-VIMP-018`. Staged execution for
  adapters other than Node, pytest, command, Vitest, Jest, Playwright and .NET
  remains open.
- The focused tests in `test/impact/dotnet-staged.test.js` check that .NET runs
  on staged source and test files while the worktree lacks the test and has
  different content, uses a staged relative tool script, binds evidence to the
  staged index, accepts `pre-commit`, fails a staged test even when the
  worktree passes, reports the failed test name, and keeps the worktree
  unchanged.

## Staged Playwright execution (0.59.0)

- `run --staged` and `pre-commit` now run selected `playwright` adapter
  components in the same disposable snapshot of the full staged index as the
  Node, pytest, command, Vitest and Jest adapters. Configuration, test
  discovery, source files and the working directory come from the snapshot.
  Playwright and its modules resolve from worktree `node_modules`, which the
  snapshot does not contain.
- Selected components with another adapter still fail with exit 4 after staged
  planning and before any test runs. Evidence keeps the staged snapshot binding
  and does not update the incremental snapshot. Failed test names use the JSON
  report and are repository-relative.
- This closes staged Playwright execution for `REQ-VIMP-018`. Staged execution
  for adapters other than Node, pytest, command, Vitest, Jest and Playwright
  remains open.
- The focused tests in `test/impact/playwright-staged.test.js` check that
  Playwright runs on staged source and test files while the worktree lacks the
  test and has different content, ignores an untracked test file, uses a tool
  from worktree `node_modules`, binds evidence to the staged index, accepts
  `pre-commit`, fails a staged test even when the worktree passes, reports the
  failed test name, and keeps the worktree unchanged.

## Staged Jest execution (0.58.0)

- `run --staged` and `pre-commit` now run selected `jest` adapter components in
  the same disposable snapshot of the full staged index as the Node, pytest,
  command and Vitest adapters. Configuration, test discovery, source files and
  the working directory come from the snapshot. Jest and its modules resolve
  from worktree `node_modules`, which the snapshot does not contain.
- Selected components with another adapter still fail with exit 4 after staged
  planning and before any test runs. Evidence keeps the staged snapshot binding
  and does not update the incremental snapshot. Failed test names use the JSON
  report and are repository-relative.
- This closes staged Jest execution for `REQ-VIMP-018`. Staged execution for
  adapters other than Node, pytest, command, Vitest and Jest remains open.
- The focused tests in `test/impact/jest-staged.test.js` check that Jest runs
  on staged source and test files while the worktree lacks the test and has
  different content, ignores an untracked test file, uses a tool from worktree
  `node_modules`, binds evidence to the staged index, accepts `pre-commit`, fails
  a staged test even when the worktree passes, reports the failed test name, and
  keeps the worktree unchanged.

## Staged Vitest execution (0.57.0)

- `run --staged` and `pre-commit` now run selected `vitest` adapter components
  in the same disposable snapshot of the full staged index as the Node, pytest
  and command adapters. Configuration, test discovery, source files and the
  working directory come from the snapshot. Vitest and its modules resolve
  from worktree `node_modules`, which the snapshot does not contain.
- Selected components with another adapter still fail with exit 4 after staged
  planning and before any test runs. Evidence keeps the staged snapshot binding
  and does not update the incremental snapshot. Failed test names use the JSON
  report and are repository-relative.
- This closes staged Vitest execution for `REQ-VIMP-018`. Staged execution for
  adapters other than Node, pytest, command and Vitest remains open.
- The focused tests in `test/impact/vitest-staged.test.js` check that Vitest
  runs on staged source and test files while the worktree lacks the test and
  has different content, ignores an untracked test file, uses a tool from
  worktree `node_modules`, binds evidence to the staged index, accepts
  `pre-commit`, fails a staged test even when the worktree passes, reports the
  failed test name, and keeps the worktree unchanged.

## Staged command execution (0.56.0)

- `run --staged` and `pre-commit` now run selected `command` adapter
  components in the same disposable snapshot of the full staged index as the
  Node and pytest adapters. Configuration, test discovery and `{tests}` file
  paths come from the snapshot, and the configured command runs with the
  snapshot as its working directory. Executables come from `PATH`, and a local
  script must be staged or use an absolute path; the snapshot has no `.venv`,
  `node_modules`, untracked files or local state.
- Selected components with another adapter still fail with exit 4 after staged
  planning and before any test runs. Evidence keeps the staged snapshot binding
  and does not update the incremental snapshot.
- This closes staged command adapter execution for `REQ-VIMP-018`. Staged
  execution for adapters other than Node, pytest and command remains open.
- The focused tests in `test/impact/command-staged.test.js` check that the
  configured command reads staged source and test files while the worktree
  lacks the test and has different content, ignores an untracked test file,
  binds evidence to the staged index, accepts `pre-commit`, fails on staged
  content even when the worktree passes, and keeps the worktree unchanged.

## Staged pytest execution (0.55.0)

- `run --staged` and `pre-commit` now run selected `pytest` adapter tests in the
  same disposable snapshot of the full staged index as the Node adapter.
  Configuration, test discovery, source files and the dependency graph come
  from the snapshot. The Python interpreter and pytest module still come from
  `NIDARIUM_VERIFY_PYTHON`, `execution.python`, worktree `.venv` or `venv`, or
  `PATH`; the Python dependency scanner reads snapshot files with that
  interpreter. Evidence keeps the staged snapshot binding and does not update
  the incremental snapshot.
- Selected components with another adapter still fail with exit 4 after staged
  planning and before any test runs. The snapshot has no `.venv`, `node_modules`,
  untracked files or local state.
- This closes staged pytest execution for `REQ-VIMP-018`. Staged execution for
  adapters other than Node and pytest remains open.
- The focused tests in `test/impact/pytest-staged.test.js` check staged pytest
  content while the worktree lacks the test, ignores an untracked failing test,
  binds evidence to the staged index, accepts `pre-commit`, fails a staged
  pytest test even when the worktree passes, and keeps the worktree unchanged.

## Staged static checks (0.54.0)

- `static --staged` writes the full staged index to a disposable directory
  outside the repository, loads configuration from it with the same staged
  configuration loader as plan and run, and runs configured checks with the
  snapshot as the working directory. `static --staged --plan` checks file
  existence in the snapshot. Unstaged configuration or file edits and untracked
  files cannot change planned files or findings. Findings and checked paths are
  repository-relative, and `config_sha256` is the staged configuration digest.
- A `--baseline FILE` path is read from the worktree and compared with the
  staged configuration digest. Check commands must be on `PATH`, or a local
  script must be in the staged index; the snapshot has no `node_modules`,
  untracked files or local state.
- This closes `static --staged` for `REQ-VIMP-018`. Staged execution for other
  adapters remains open.
- The focused tests in `test/impact/static-staged.test.js` check staged
  configuration, staged file content, ignored unstaged configuration, file and
  untracked changes, staged plans with a staged addition and deletion, baseline
  comparison from a worktree baseline file, and an unchanged worktree.

## Staged configuration, discovery and graph (0.53.0)

- `plan --staged` and staged runs (`run --staged`, `pre-commit`) now load the
  configuration, test discovery and dependency graph from a disposable snapshot
  of the full staged index. Unstaged edits, untracked files and deletions in the
  worktree cannot change selection or add tests. `run --staged` plans and runs
  against the same snapshot; the Node adapter restriction is checked after
  staged planning and before any test runs. The plan reports the repository configuration path
  and the staged configuration digest, and its workspace digest is the staged
  index digest.
- Staged evidence compares the recorded configuration digest with the staged
  configuration content, so an unstaged edit to the configuration does not
  invalidate evidence tested against the staged index. Local state (recorded
  regression cases, coverage map, Graphify edges) and an interpreter in `.venv`
  still come from the worktree and host. A configuration outside the repository
  is read from its path. Errors name the repository path, not the snapshot path.
- This closes staged configuration and graph selection for `REQ-VIMP-018`.
  Staged execution for other adapters and `static --staged` remain open.
- The focused tests in `test/impact/staged-source.test.js` check staged
  configuration, staged test discovery, the staged dependency graph, unchanged
  worktree, staged evidence verification with a different worktree configuration
  and missing staged configuration error paths.

## Optional Git pre-commit hook (0.52.0)

- `hook install` writes a managed pre-commit hook in the resolved Git hooks
  folder (`core.hooksPath` when set, otherwise the default hooks path). The hook
  runs `nidarium-verify pre-commit` with the Node and CLI paths recorded at
  install time. `hook remove` removes only a managed hook. `hook status` reports
  `installed`, `absent` or `foreign`. Install and remove refuse to overwrite or
  delete a foreign hook (exit 4).
- The hook is developer feedback, not a merge gate. `git commit --no-verify`
  bypasses it. Normal verification stays read-only for tracked files; the hook
  writes only the usual local evidence and history.
- This closes the optional hook installer for `REQ-VIMP-018`. Staged execution
  for other adapters, staged configuration and graph selection and
  `static --staged` remain open.
- The focused tests in `test/impact/hook.test.js` check install, status, remove,
  refusal of a foreign hook, `core.hooksPath`, hook execution through
  `git commit` and bypass with `--no-verify`.

## Direct staged check and failure guidance (0.51.0)

- `nidarium-verify pre-commit` runs the staged Node check directly, without a
  Git hook. Evidence records `command: "pre-commit"` with the same staged
  snapshot binding and exit codes as `run --staged`. It rejects
  `--working-tree`, `--staged`, `--base` and `--incremental`. A local
  pre-commit check is developer feedback, not a merge gate.
- Human output from a failed, incomplete or stale staged check lists the failed
  tests (or component), the staged changes and the next step to fix and rerun.
  Lists are bounded to ten entries.
- This is a partial step for `REQ-VIMP-018`. Staged execution for other
  adapters, staged configuration and graph selection, `static --staged` and the
  optional Git pre-commit hook installer remain open.
- The focused tests in `test/impact/staged-run.test.js` check the direct
  command, scope rejection, snapshot-bound evidence and the failure guidance.

## Staged Node test execution (0.50.0)

- `run --staged` selects from staged changes as `plan --staged` does, then
  writes the full staged index into a disposable directory outside the
  repository and runs the selected tests there. `node --test` sees staged
  content only, so unstaged edits cannot mask a failure.
- It supports components with the `node` adapter only. A selected component
  with another adapter fails with exit 4 before any snapshot or test runs.
- Evidence adds a `snapshot` block with `kind: "staged-index"`, the tested
  digest and the number of written files. The workspace content digest before
  and after execution is the staged index digest, so an index change during
  the run produces `stale-workspace` (exit 6). The run writes evidence and
  history, changes no tracked file and does not update the incremental
  snapshot.
- `verify-evidence` and `doctor` compare staged evidence with the current
  staged index, so later unstaged edits keep it valid and a staged change
  makes it stale.
- Limits: the snapshot has no `node_modules`, untracked files or local state.
  Symlinks and submodules are not written. Configuration, discovery and the
  dependency graph still come from the worktree.
- This is a partial step for `REQ-VIMP-018`. Staged execution for other
  adapters, staged configuration and graph selection, actionable hook failures
  and the optional pre-commit hook remain open.
- The focused tests in `test/impact/staged-run.test.js`,
  `test/impact/staged-snapshot.test.js` and `test/impact/cli.test.js` check
  staged-only execution, ignored unstaged edits, snapshot-bound evidence,
  validation against the staged index, the `doctor` stale-evidence warning, a
  mid-run index change, no-tests-required evidence, the adapter restriction and
  command scope.

## Staged syntax snapshot (0.49.0)

- `syntax --staged` writes the changed staged files from the Git index into a
  disposable directory outside the repository, checks them there with
  `node --check` and removes the directory. The snapshot holds stage 0 blobs
  only, so unstaged edits, untracked files and `.nidarium-verify/` state do not
  affect the result. Findings and checked paths stay repository-relative.
- An unresolved merge conflict in the index fails with an explicit message
  (exit 4). Symlinks and submodules are not written to the snapshot.
- `syntax --staged --plan` lists the staged JavaScript files without running
  commands. `run` and `static` still reject `--staged`, and the engine rejects
  staged execution before taking the run lock.
- This is a partial step for `REQ-VIMP-018`. Staged test execution, evidence
  bound to the staged snapshot, actionable hook failures and the optional
  pre-commit hook remain open.
- The focused tests in `test/impact/staged-snapshot.test.js`,
  `test/impact/syntax.test.js` and `test/impact/cli.test.js` check snapshot
  isolation, the stable snapshot digest, conflict rejection, staged-only syntax
  findings, an unchanged worktree and command restriction.

## Staged index scope (0.48.0)

- `plan --staged` reads the Git index and reports staged changes against `HEAD`,
  with line ranges from the staged diff. Unstaged changes, untracked files and
  worktree edits are excluded, and the command does not modify the worktree.
- `run`, `syntax` and `static` reject `--staged`, and the engine rejects staged
  execution, because they would read worktree content. A safe snapshot of
  staged content is not implemented.
- This is a partial step for `REQ-VIMP-018`. Configuration, discovery and the
  dependency graph still come from the current worktree. Safe staged snapshot
  validation, evidence bound to that snapshot, actionable hook failures and the
  optional pre-commit hook remain open.
- The focused tests in `test/impact/git.test.js` and `test/impact/cli.test.js`
  check staged-only changes, staged ranges, exclusion of unstaged and untracked
  files, an unchanged worktree, scope conflicts and command restriction.

## Syntax analyzer identity (0.47.0)

- `syntax` results now record `analyzer: {id: "node", version}` from the Node
  runtime that ran the check.
- A syntax baseline must match that analyzer identity. A different Node version,
  or a baseline without an analyzer identity, is incompatible: current findings
  become `indeterminate` and exit 5.
- Configured static baselines do not record an analyzer identity because the
  tool does not query external tool versions. A baseline with an analyzer
  identity is incompatible with a provider that does not report one.
- This is a partial step for `REQ-VIMP-016`. A protected baseline capture
  workflow, tool-version identity for configured external tools and consumer
  blocking policy remain open.
- The focused test in `test/impact/baseline.test.js` checks the recorded
  analyzer identity, analyzer version mismatch, a baseline without an analyzer
  identity and rejection of an analyzer identity on a configured static
  baseline.

## Syntax baseline comparison (0.46.0)

- `syntax --baseline FILE` compares node syntax findings with a saved
  `syntax --format json` result using the same comparison schema and
  classifications as `static --baseline`.
- A syntax baseline must match the `node-syntax` provider identity and schema.
  It has no configuration digest, so the comparison reports
  `config_sha256: null`.
- Missing, malformed or incompatible baselines make current findings
  `indeterminate` and exit 5. The tool only reads the baseline file.
- `node-syntax` now declares `baseline_support: true`; both static providers
  support baseline comparison.
- This is a partial step for `REQ-VIMP-016`. A protected baseline capture
  workflow, tool-version identity beyond the provider version and consumer
  blocking policy remain open.
- The focused test in `test/impact/baseline.test.js` checks unchanged findings
  after a line shift, new and resolved syntax findings, provider
  incompatibility and the `--baseline` command restriction.

## Baseline-aware static findings (0.45.0)

- Static findings from `syntax` and `static` now include a line-independent
  `fingerprint` from provider, rule, path and message. `static` results also
  record `config_sha256`.
- `static --baseline FILE` reads a saved `static --format json` result and
  classifies findings as `new`, `worsened`, `unchanged`, `resolved` or
  `indeterminate` in `nidarium-verify-baseline-comparison/v1`. The tool reads
  the baseline file and never writes or replaces it.
- Matching ignores line shifts and follows Git rename old paths. A baseline
  with another schema, provider version or configuration digest is
  incompatible. Missing or incompatible baselines make current findings
  `indeterminate` and exit 5.
- Baseline findings count as `resolved` only when the run finished and checked
  that file (or its renamed target). Unchecked files and incomplete scans stay
  `indeterminate`, so an excluded finding is not reported as resolved.
- `configured-static` now declares `baseline_support: true`; other providers
  still declare `false`.
- This is a partial step for `REQ-VIMP-015` and `REQ-VIMP-016`. Syntax baseline
  comparison, a protected baseline capture workflow, tool-version identity
  beyond the provider version and consumer blocking policy remain open.
- The focused test in `test/impact/baseline.test.js` checks all five
  classifications, line shifts, renames, configuration and provider
  incompatibility, missing or malformed baselines and incomplete scans.

## Static check plans (0.44.0)

- `syntax --plan` and `static --plan` list the work without running
  `node --check` or configured commands. `--plan` is valid only for `syntax`
  and `static` and exits 4 for other commands.
- Both return schema `nidarium-verify-static-plan/v1`. `syntax --plan` reports
  `status`, `files`, `missing` and `unsupported`. `static --plan` reports
  `status`, `checks` with matched `files` and `missing`, `unsupported` and
  `scope_expansions`.
- A plan runs no command, writes no evidence and exits 0 unless configuration
  or usage is invalid. Missing files are listed, and a later run reports them
  as incomplete.
- This is a partial step for `REQ-VIMP-014` and `REQ-VIMP-015`. Provider-backed
  test planning and the remaining static providers remain open.
- The focused test in `test/impact/static-plan.test.js` checks both commands,
  missing files, unsupported scope and that no configured command runs.

## Configured static checks (0.43.0)

- `nidarium-verify static [scope]` runs commands from the new optional
  `static_checks` configuration list on changed files that match each entry's
  `files` globs. It needs a valid configuration with at least one entry.
- The exact command token `{files}` expands to the matched files. Output lines
  in `path:line[:column]: message` form become normalized findings: the
  configured check `id` is `rule`, `configured-static` is `provider`, and
  severity is `error`.
- `passed` and `no-files` exit 0; `findings` exits 3; `unsupported`,
  `missing-tool`, `parser-failure` and `incomplete` exit 5. Deleted files are
  skipped, missing files are incomplete, and the 30 second timeout can be
  changed with `--timeout`. A check command without `{files}` runs on the whole
  project and records the scope expansion in `scope_expansions[]`. Only
  commands written in the configuration run.
- The provider is declared in `providers` as `configured-static` (category
  `static`, minimum safe scope `file`, parser `location-lines`).
- This adds configured static commands for `REQ-VIMP-015`. Formatting, lint,
  type checking, complexity tools and profile integration remain open.
- The focused test in `test/impact/static-checks.test.js` checks findings,
  outcomes, configuration errors, path normalization and command argument
  expansion.

## JavaScript syntax provider (0.42.0)

- `nidarium-verify syntax [scope]` is the first static provider. It checks
  changed `.js`, `.mjs` and `.cjs` files with `node --check` and needs no
  configuration.
- Syntax errors become normalized findings with provider, rule, severity,
  path, range and message. The provider is also declared in `providers` as
  `node-syntax` (category `static`, minimum safe scope `file`).
- Unsupported `.jsx`, `.ts`, `.tsx`, `.mts` and `.cts` files, a missing tool,
  unparsable `node --check` output, timeouts and missing files are explicit
  non-success outcomes. Deleted files are skipped and a clean change with no
  JavaScript files reports `no-files`.
- This is a partial step for `REQ-VIMP-015`. Formatting, lint, type checking,
  complexity and configured static commands remain open.
- The focused tests in `test/impact/syntax.test.js` and
  `test/impact/providers.test.js` check the outcomes, finding shape and
  declaration.

## Shared impact representation (0.41.0)

- `plan.impact` adds a versioned representation (`nidarium-verify-impact/v1`)
  and the same builder is exported as `./impact/representation/v1`. It holds
  normalized changed paths with optional ranges, affected components, affected
  dependencies with reverse-graph distances, unresolved edges, fallback reasons
  and graph provenance in sorted form.
- The lexical JavaScript scanner now records each unresolved edge (`from` and
  `specifier`) in the graph. `graph.unresolved_imports` is unchanged.
- The representation depends on the change set, graph and project
  configuration, not on a test or static provider. `fallback_reasons` are
  computed from those inputs and are not copied from test selection;
  `plan.selection.fallbacks` remains the selector's own list.
- This is a partial step for `REQ-VIMP-013`. Provider adoption and static
  providers remain open.
- The focused test in `test/impact/representation.test.js` checks the fields and
  deterministic output.

## Changed ranges in plan output (0.40.0)

- Plan `changes[]` entries add `ranges` when Git reports new-file lines:
  sorted 1-based inclusive `{start, end}` objects, with adjacent and
  overlapping hunks merged.
- Working-tree, delivery and incremental scopes compute ranges from the diff of
  the compared content. Untracked, deleted and pure renamed files have no
  ranges. Incremental changes omit ranges for files that were already modified
  at snapshot time, because the snapshot stores hashes only.
- Evidence output is unchanged.
- This is a partial step for `REQ-VIMP-013`. The provider-neutral shared
  representation is not implemented.
- Focused tests in `test/impact/git.test.js` and `test/impact/cli.test.js`
  check the ranges.

## Provider declarations (0.39.0)

- `nidarium-verify providers [--format json]` lists one declaration for each
  built-in test adapter: identifier, version, category, languages, files, tool
  commands, tool modules, file prerequisites, configuration schema, minimum
  safe scope, incremental capability, fallback, timeout, result parser and
  baseline support. The fallback and timeout fields match the selector and
  runner rules.
- The command reads built-in data only. It needs no repository or configuration
  and runs no command.
- This is a partial step for `REQ-VIMP-014`. Provider-backed planning, static
  providers, baseline findings and profiles remain unimplemented.
- The focused test in `test/impact/providers.test.js` checks the declarations
  and the command.

## Clean packed install check (0.38.0)

- `test/packed-install.test.js` runs `npm pack` and installs the tarball
  offline into an empty directory outside the checkout.
- It imports every package export, runs the skill entry point, and uses the
  installed `nidarium-verify` command to run `init` and `plan` in a separate
  Git repository.
- The check uses only a local tarball. Publication, licensing and release
  authority remain with the owner.

## Python and mixed-language example (0.37.0)

- `examples/python-mixed/` is a small mixed repository with a Python pytest
  backend, a Node frontend, and an explicit template mapping.
- The focused test in `test/impact/examples.test.js` copies the example into a
  disposable Git repository and checks template, static source and Python model
  changes.
- This completes the example part of the backlog item; a clean packed install
  outside Nidarium remains open.

## History mode display (0.36.0)

- `history` text output shows each run's selection mode (`affected`, `smoke` or
  `full`). A record without `mode` shows `-`.
- JSON output is unchanged.
- The focused test in `test/impact/history.test.js` checks the affected and full
  rows and the old record.

## Doctor local state checks (0.35.0)

- `doctor` checks `.nidarium-verify/coverage-map.json`,
  `.nidarium-verify/graphify-edges.json` and
  `.nidarium-verify/regression-cases.json` when each file exists.
- A valid file shows its count: tests, edges or cases. An invalid file shows a
  warning with the reason. Doctor changes no file and still exits 0 for
  warnings.
- The focused test in `test/impact/onboarding.test.js` checks the counts and
  the invalid-file warnings.

## History selection time display (0.34.0)

- `history` text output shows each run's selection time in milliseconds. A
  record written before 0.32.0 has no `selection_ms` field and shows `-`.
- JSON output is unchanged.
- The focused test in `test/impact/history.test.js` checks the time and the old
  record.

## Doctor history check (0.33.0)

- `doctor` reads `.nidarium-verify/history.jsonl` when the file exists and
  reports the recorded run count. Unreadable lines are counted and shown as a
  warning; doctor still exits 0.
- The focused test in `test/impact/onboarding.test.js` checks both lines.

## Selection timing (0.32.0)

- `plan` returns `timing.selection_ms`: the wall time from the start of the
  plan to the finished selection, including file discovery and the graph.
- `run` stores `timing.selection_ms` in the evidence file and `selection_ms` in
  each history record.
- The time is a wall-clock measurement with millisecond rounding. It lets a
  pilot measure the five-second selection target; no target is claimed here.
- The focused test in `test/impact/history.test.js` checks the plan, evidence
  and history fields.

## Run history and coverage map (0.31.0)

- Each run appends a compact record to `.nidarium-verify/history.jsonl`, under
  the run lock; `history` lists it and skips unreadable lines.
- `coverage import|list|remove` maintain `.nidarium-verify/coverage-map.json`
  from per-test LCOV output. The selector adds mapped tests with the
  `coverage-map` rule and never removes a test.
- `graphify import|show|remove` keeps recommendation-only edges in
  `.nidarium-verify/graphify-edges.json`; the selector adds tests with the
  `graphify-recommendation` rule and keeps every fallback (`REQ-GRAPH-027`).
- The Node TAP summary now names `uncaughtException`, `unhandledRejection` and
  `hookFailed` entries as `runnerErrors` and in the detail line. Ordinary
  assertion failures (`testCodeFailure`) are not runner errors. This is code
  behavior only; `REQ-QA-008` stays proposed and unaccepted.
- Not done: running coverage or Graphify, judging map freshness, history
  retention or signing.
- `doctor` warns with a `stale-evidence` line when `.nidarium-verify/evidence.json`
  exists and the workspace changed since it was written. The warning keeps
  exit 0.
- Focused tests: `test/impact/history.test.js`, `test/impact/coverage.test.js` and
  `test/impact/graphify.test.js`. The stale-evidence line is covered in
  `test/impact/onboarding.test.js`.

## Run lock holder check (0.30.0)

- `doctor` adds a `run-lock` line when `.nidarium-verify/run.lock` names a
  process that is still alive. The line is informational. It says that a run
  now stops with exit code 6.
- This case is the one that blocks a run. A stale lock stays a warning.
- Only an error changes the `doctor` exit code.
- The focused test writes the test process id into the lock and checks the
  informational line, the wording and that the file stays.

## Stale run lock warning (0.29.0)

- `doctor` warns when `.nidarium-verify/run.lock` has no readable content or
  names a process that is not running. The warning names the holder and says
  that the next run reclaims the lock.
- A stale lock does not block a run, because the next run reclaims it. Exit
  code 6 means the lock names a process that is still alive.
- The check is a warning only. It removes nothing and does not change the
  `doctor` exit code.
- The focused test uses a lock from a finished child process and an empty lock,
  and checks that `doctor` exits 0 and keeps the file.

## Atomic state and the run lock (0.28.0)

- Evidence, regression cases and the incremental snapshot go through one
  writer. It writes the complete JSON to a temporary file and renames it into
  place. A failure removes the temporary file and keeps the previous content.
- `run` holds `.nidarium-verify/run.lock` for the whole run. A second run stops
  with exit code 6 before it plans or executes, so the two runs cannot write
  the same evidence and snapshot.
- A lock left by a crash names its process. The next run reclaims a lock with
  no content or with a process that is gone. The reclaim reads the lock and
  then removes it, so a run that starts in that short gap can overlap; the
  atomic writes keep both files valid. The focused test makes a write fail and
  starts a run while the lock is held, then reclaims an empty lock and a lock
  whose process has exited.

## Adapter output and ignore rules (0.27.0)

- `doctor` warns when adapter output is not ignored: `Cargo.lock` and
  `target/` for cargo, `.godot/` for Godot. A run changes the workspace digest
  and can then report `stale-workspace`.
- The check uses `git check-ignore` and writes nothing. It prints no result
  when the paths are ignored.
- The focused test runs `doctor` before and after a `.gitignore` edit and
  checks the warning and its absence.

## Deleted regression tests (0.26.0)

- A regression case whose test file was deleted no longer stops a plan with a
  config error. The plan notes the missing case, keeps the other cases, and
  `regression list` marks it as missing.
- The case stays in the record until an operator removes it or restores the
  test. The focused test deletes a recorded test file and checks the note, the
  other selection and the missing mark.

## Incomplete Node runs (0.25.0)

- A Node TAP run that ends without a complete summary is `incomplete`, not
  `failed`. A crash or a signal kill leaves no known test result, and a
  nonzero exit alone does not prove a test failed.
- A complete summary still decides: a failed or cancelled test, or a nonzero
  exit, is failed.
- The focused test kills the TAP runner from a test file, checks the
  `incomplete` evidence status and exit code 5, and leaves the failure paths
  unchanged.

## Node failed-file names (0.24.0)

- A failed Node test is recorded as `FILE :: title` from the TAP `location`
  block. `regression add` infers the file without `--test` for the adapter that
  most repositories use.
- A location that does not name a selected test file, or a failure with no
  location, keeps its title alone. That name cannot be inferred, and
  `regression add` still asks for `--test`.
- A throw inside an imported helper still reports the selected test file,
  and the focused test asserts that attribution.
- The focused test runs a failing Node file, reads the evidence name and then
  records the case without `--test`.

## Failed names and case review (0.22.0)

- Each adapter records the failed test names that its tool prints. The command
  adapter reports none. Names do not replace counts or exit codes.
- `regression add` can infer the test file when the evidence names exactly one
  failed test file. Several candidates are listed, not guessed.
- Each case has a review date, 90 days by default. `regression confirm` moves
  it. A due case still runs, and the plan notes that it is due. A review date
  never removes coverage.

## Deferred

test-result caching,
per-test selection, distributed execution, UI, MCP, hosted services, LLM
analysis and advanced analytics. These do not block the standalone MVP.

## Requirement and work-item handling

- Proposed IDs `REQ-VIMP-001` to `REQ-VIMP-012` are in
  `requirements/test-impact.sdoc`. They are not accepted. The 2026-12-19
  [standalone-expansion reconciliation](standalone-expansion-reconciliation.md)
  added `REQ-VIMP-013` to `REQ-VIMP-018` as planned scope (approved for
  planning, not implemented or verified) and archived the incoming proposal.
- `REQ-GRAPH-027` remains the accepted recommendation-only constraint; this
  tool never turns graph-derived information into a required-check replacement.
- No Nidarium requirement is marked accepted and no acceptance record changed.
- This MVP is treated as P0 for the Verify destination. Unrelated enhancements
  were not implemented in this change.
- No scheduler work item was created; this document is the delivery record until
  the work is registered.

## Selection decision

The engine belongs in Nidarium Verify, consistent with the extraction plan. It
extends the existing Node package and reuses its command and TAP helpers. It
does not add a second verification service, a database or a competing factory
implementation. Nidarium retains check selection, release policy, evidence
authority and merge gates.

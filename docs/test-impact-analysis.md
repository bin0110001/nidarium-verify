# Test impact analysis and local verification (0.75.0)

This page describes the standalone impact MVP in `@nidarium/verify`. It selects
the tests affected by a Git change, runs them locally and writes evidence bound
to the tested content. It is a library and CLI, not a service, a release gate or
an acceptance claim.

- [Reconciliation and scope](test-impact-reconciliation.md)
- [Language and runner adapters](test-impact-adapters.md)
- [Evidence](test-impact-evidence.md)
- [GitHub Actions migration](test-impact-ci-migration.md)
- [Portable agent skill](../skills/affected-verification/SKILL.md)
- [Python and mixed-language example](../examples/python-mixed/README.md)
- [Proposed requirements](../requirements/test-impact.sdoc)
- [Requirement status](requirements-status.md)

## Quick start

Requirements: Node 22 or newer and Git. Python is required only for Python
dependencies and pytest. No runtime npm dependencies are declared.

```sh
npm ci --offline --ignore-scripts
npm test
node shared/scripts/nidarium-verify.js version
node shared/scripts/nidarium-verify.js init
node shared/scripts/nidarium-verify.js doctor
```

In an external repository, copy or install the package, add a configuration and
run:

```sh
nidarium-verify plan --working-tree
nidarium-verify plan --staged
nidarium-verify run --staged
nidarium-verify pre-commit
nidarium-verify hook status
nidarium-verify syntax --staged
nidarium-verify static --staged
nidarium-verify run --working-tree
nidarium-verify run --base origin/main
nidarium-verify run --mode smoke
nidarium-verify run --mode full
nidarium-verify explain --file webapp/db.py
nidarium-verify run --format json
```

The command reads `nidarium-verify.yaml`, `nidarium-verify.yml`,
`.nidarium-verify.yaml`, `.nidarium-verify.yml` or `nidarium-verify.json` from
the repository root. Use `--config FILE` to select another file and `--root DIR`
to select another repository root. The root must be the Git top level.

## Comparison scopes

| Scope | Changes included | Delivery claim |
| --- | --- | --- |
| `--working-tree` (default) | Staged, unstaged and untracked files against `HEAD` | No |
| `--staged` | Staged changes in the Git index against `HEAD` (`plan`, `syntax`, `run` and `static`) | No |
| `--base REF` | Merge base of `REF` and `HEAD`, plus the working tree | Yes; recorded as delivery |
| `--incremental` | Changes since the last successful snapshot, plus new commits | No |

`--staged` reads the Git index. For `plan` (`0.48.0`) it reports staged
changes against `HEAD`, with line ranges from the staged diff. Unstaged
changes and untracked files do not change the list. Since `0.53.0`,
`plan --staged` and staged runs load configuration, test discovery and the
dependency graph from a disposable snapshot of the staged index, so unstaged
edits cannot change selection. The plan reports the repository configuration
path and the staged configuration digest, and its workspace content digest is
the staged index digest. `static --staged` (`0.54.0`) loads configuration and
changed files from the same kind of full staged snapshot and runs configured
checks in it, so unstaged edits cannot change findings. Since `0.55.0`,
`run --staged` and `pre-commit` also run staged pytest tests in the same kind
of snapshot, since `0.56.0` they also run staged command adapter tests there,
since `0.57.0` they also run staged Vitest tests there, since `0.58.0` they
also run staged Jest tests there, since `0.59.0` they also run staged
Playwright tests there, since `0.60.0` they also run staged .NET tests there,
since `0.61.0` they also run staged Cargo tests there, and since `0.62.0`
they also run staged Godot/GdUnit tests there. Staged planning and runs do not
read worktree local selection state: regression cases, the coverage map and
Graphify edges are ignored, so an edit to `.nidarium-verify/` cannot change
staged selection. Working-tree, delivery and incremental scopes still use
them, and baseline files still come from the worktree. A staged plan adds a
note that says local selection state was ignored. `plan --staged` reports a
`staged` block with `supported` and `unsupported_adapters`, and a human warning
when a selected adapter has no staged support; `doctor` reports a
`staged-adapters` check. The provider schema stays
`nidarium-verify-providers/v1` and treats added fields as additive.

`syntax --staged` (`0.49.0`) writes the changed staged files from the Git index
into a disposable directory outside the repository and checks them there.
Unstaged edits, untracked files and `.nidarium-verify/` state are absent from
that snapshot, so unstaged changes cannot cause a finding. Findings and checked
paths use repository-relative paths, and the worktree is not modified. An
index with unresolved conflicts is an error (exit 4).

`run --staged` (`0.50.0`) runs the selected tests against a disposable copy of
the full staged index in a directory outside the repository. It supports
components with the `node`, `pytest` (`0.55.0`), `command` (`0.56.0`),
`vitest` (`0.57.0`), `jest` (`0.58.0`), `playwright` (`0.59.0`), `dotnet`
(`0.60.0`), `cargo` (`0.61.0`) and `godot` (`0.62.0`) adapters. Unstaged
edits, untracked files, `node_modules`, `.venv`, symlinks, submodules and
`.nidarium-verify/` state are absent from the snapshot. Planning and execution
share one snapshot. The pytest interpreter and pytest module still come from
the worktree or host: `NIDARIUM_VERIFY_PYTHON`, the `execution.python` array,
worktree `.venv` or `venv`, then `PATH`. Command adapter executables come from
`PATH` or an absolute host path; a relative script path resolves in the
snapshot, so the script must be staged. Vitest, Jest and Playwright resolve
their binaries and modules from worktree `node_modules`, while their working
directory and selected files come from the snapshot. Playwright also sets
`NODE_PATH` to worktree `node_modules`, so a staged test file can require
`@playwright/test`. The .NET SDK command comes
from `execution.dotnet`, `NIDARIUM_VERIFY_DOTNET` or `PATH`, and the project
path and working directory come from the snapshot. The Cargo command comes from
`execution.cargo`, `CARGO`, `PATH` or `CARGO_HOME/bin`, and the manifest path
and working directory come from the snapshot; Cargo build output stays in the
disposable snapshot. The Godot command comes from `execution.godot`, `GODOT`
or `PATH`, and the project path and working directory come from the snapshot;
the `.godot/` cache and temporary report directory stay in the disposable
snapshot. Before GdUnit4, a staged Godot run executes `godot --headless
--import` in the snapshot. This builds the class cache for projects that
ignore `.godot/`, so they do not need to stage a generated cache. A failed or
timed-out project import is `incomplete`.

Tools and installed dependencies outside the Git index are not part of the
staged snapshot or digest. This includes `node_modules`, `.venv`, package
caches and build output. Evidence records each executed component's resolved
tool in `execution.components[].tool` as `{name, version, source}`. `source` is
`runtime` for Node, `worktree` for `node_modules` tools or a repository
`.venv`, `environment` for an environment override, `config` for a configured
command or `execution.*` array, `host` for PATH or default discovery, and
`missing` when no tool was found. The version comes from the installed
manifest for Node tools, `python -m pytest --version` for the default pytest
command, or `<tool> --version` for a single-executable .NET, Cargo or Godot
command. A `command` component probes its executable with `--version`, or with
its `version_command` when configured, and takes the first version-like token.
A component with `version_command` uses that probe. It is `null` when the
version cannot be probed safely, such as a `pytest` command override without
`version_command`. A change to a worktree tool changes its recorded
identity in later evidence, while the staged digest stays bound to the index;
`verify-evidence` checks the digest and configuration by default, not tools. Add `--strict-tools` to reject evidence when a resolved tool name, version or source, or the Python toolchain, differs from the recorded identity; `doctor` warns about the same drift for both evidence files.
Cargo target and `Cargo.lock` and .NET `bin/` and `obj/` stay in the disposable
snapshot and are rebuilt on each staged run. Package caches such as the NuGet
global packages folder still come from the host.

Evidence records the tested snapshot in a `snapshot` block with the
staged index digest and file count from the full staged index. The run writes
`.nidarium-verify/evidence-staged.json` by default, or the `--report` path, and
appends history. It changes no tracked file and does not update the incremental
snapshot, and it does not replace delivery evidence in
`.nidarium-verify/evidence.json`. Focused real-tool staged tests in
`test/impact/real-tools-staged.test.js` cover Vitest, Jest, Playwright, pytest,
.NET, Cargo and Godot when the tools are installed and skip with a reason when
missing; the Node and command staged tests already use real Node. The Godot
coverage includes a stub GdUnit script and the real GdUnit4 addon when
`GDUNIT4_ADDON` points to a GdUnit4 checkout or its `addons/gdUnit4` directory.

`pre-commit` (`0.51.0`) is the direct staged check command. It runs the same
check as `run --staged` and rejects scope flags, because it always checks
staged content. Its evidence records `command: "pre-commit"` with the same
staged snapshot binding and writes `.nidarium-verify/evidence-staged.json` by
default. Human output from a failed, incomplete or stale staged check
lists the failed tests, the staged changes and the next step. Lists are bounded
to ten entries. A local pre-commit check is developer feedback, not a merge
gate.

`hook install`, `hook remove` and `hook status` (`0.52.0`) manage an optional
Git pre-commit hook in the resolved Git hooks folder, including `core.hooksPath`.
The hook runs `nidarium-verify pre-commit` with the Node and CLI paths recorded
at install time; rerun install if the CLI moves. Install and remove refuse to
change a hook that nidarium-verify did not install. The hook is developer
feedback, not a merge gate: `git commit --no-verify` bypasses it.

`--incremental` needs `.nidarium-verify/snapshot.json`. The snapshot stores the
commit, the tested content digest and the per-file hashes of the content that
was dirty when validation passed. A later run excludes files whose hash still
matches that snapshot. The snapshot is written only after a successful run,
not after a failure, timeout or workspace change.

Missing commits, an unresolvable reference, a merge base that does not exist
and an unusable snapshot are explicit errors. Incremental output always says
that it is not delivery validation.

Plan `changes[]` entries have `status`, `path` and `old_path`. When Git reports
new-file lines, they also have `ranges`: sorted 1-based inclusive `{start, end}`
objects, with adjacent and overlapping hunks merged. Untracked files, deleted
files and pure renames have no ranges. For `--incremental`, a file that was
already modified when the snapshot was written has no ranges, because the
snapshot stores hashes, not content. Evidence output does not include ranges.

Plan output also has a versioned impact representation, `plan.impact`
(`nidarium-verify-impact/v1`), also exported as
`@nidarium/verify/impact/representation/v1`. It contains the sorted normalized
`changed_paths` (the same entries as `changes[]`), `affected_components`,
`affected_dependencies` with reverse-graph distances, `unresolved_edges` from
the lexical JavaScript scanner, `fallback_reasons` and `graph_provenance`
(scanners, node count and Python interpreter identity). `fallback_reasons`
entries have `{rule, path, component, detail}` and are computed from the change
set, graph and project configuration. `selection.fallbacks` remains the test
selector's own list. The representation does not read selection results or run
a provider. A staged plan also has a `staged` block with `supported` and the
sorted `unsupported_adapters` of selected components; a staged run rejects
these adapters before it starts a tool. Working-tree plans do not include the
block.

## Selection rules

The selector takes the union of:

1. Changed test files.
2. Explicit `mappings` entries.
3. Direct test dependents of a changed source file.
4. Transitive test dependents, traversed through the reverse dependency graph
   with cycle protection.
5. Test naming and directory conventions.
6. `selection.mandatory_smoke` tests.
7. Component-wide validation from `components[].triggers`.
8. Configured `full_suite_triggers`.

Every selected test carries one or more reasons with the rule name and a
detail. Reasons are sorted so that identical inputs produce identical JSON.

The dependency graph is built from current files. An import of a deleted or
renamed module still creates a reverse edge from the importing test. A deleted
or renamed file also expands selection to its whole component, so a past graph
is not rebuilt.

### Conservative fallback

The selector expands instead of assuming that unselected tests are safe:

| Situation | Fallback |
| --- | --- |
| Changed source has no discoverable test dependent | All tests in its component |
| Deleted or renamed source or test | All tests in its component |
| Changed source, or a selected test, has a dynamic, unresolved or unparsable dependency | All tests in its component |
| Shared fixture has no discoverable dependent | All tests of its owning components |
| Build or dependency configuration changed | Full suite |
| Unknown, unmapped file | Full suite |
| Full-suite trigger matched | Full suite |

Naming conventions alone never justify exclusion.

## Configuration (version 1)

```yaml
version: 1

selection:
  default_mode: affected
  granularity: test_file
  mandatory_smoke:
    - tests/smoke.test.js

execution:
  timeout_seconds: 900
  max_output_bytes: 200000
  # python: [py, -3]          # optional interpreter command override
  # dotnet: [dotnet]          # optional SDK command override
  # cargo: [cargo]            # optional Rust tool command override
  # godot: [godot]            # optional Godot command override

tool_versions:
  node: '22'                  # exact version or prefix at a dot boundary
  python: '3.12'
  pytest: '8.3'
  'component:backend': '8.3'
  'static:lint-js': '1.0'

static_checks:
  - id: lint-js
    category: lint
    command: [node, scripts/lint.js, '{files}']
    # version_command: [eslint, --version]
    files:
      - webapp/static/**/*.js
    parser: location-lines

components:
  - id: backend
    source:
      - webapp/**
    tests:
      - tests/test_*.py
    adapter: pytest
    python_roots:
      - webapp
    timeout_seconds: 600

  - id: browser
    source:
      - webapp/static/**
      - webapp/templates/**
    tests:
      - tests/*-ui-test.js
    adapter: command
    command: [node, scripts/run-ui-tests.js, '{tests}']
    # version_command: [node, --version]
    success_pattern: 'UI tests passed'
    smoke:
      - tests/ui-smoke-test.js

mappings:
  - changed:
      - webapp/db.py
    include:
      - tests/test_database*.py
      - tests/test_migrations*.py

full_suite_triggers:
  - pyproject.toml
  - requirements*.txt
  - package-lock.json
  - Dockerfile

fixtures:
  - test/fixtures/**

regression:
  schedule: daily
  before_stable_release: full
```

Rules:

- `version` must be `1`.
- `tool_versions` is an optional mapping to a required version string. Keys
  are standard tool names (`node`, `python`, `pytest`, `vitest`, `jest`,
  `playwright`, `dotnet`, `cargo`, `godot`), `component:<id>` for a configured
  component, or `static:<id>` for a configured static check. Referenced ids
  must exist. A leading `v` is ignored. An expected value matches the resolved
  version exactly or as a prefix at a dot boundary: `22` matches `22.14.0`,
  `3.12` matches `3.12.4`, and `1.2.3` does not match `1.2.30`.
  `doctor` reports `tool-versions` as `ok` when all declared versions match and
  warns with the expected and resolved values when any differ or the tool is
  missing. `run`, `run --staged`, `pre-commit` and `static` (not `--plan`)
  check every declared tool before execution and stop with exit code 4 on a
  mismatch without running tests or checks or writing evidence. `plan`,
  `static --plan` and `syntax` do not check expected versions. Staged runs and
  `static --staged` use the staged configuration.
- A `command` component and a configured static check probe their executable
  with `<command[0]> --version` by default and take the first version-like
  token. Add an optional `version_command` list to a component or static check
  to probe a different command, such as `[python, -m, pytest, --version]` for a
  `pytest` command override. The probe result is recorded as the tool version
  with source `config`; a probe failure or missing version token leaves
  `version` as `null`. Static run output includes a `tools` mapping from check
  id to `{name, version, source}` for checks that run. `static --plan` has no
  `tools` mapping and runs no version probes.
- `components` must be a non-empty list with unique ids and non-empty `source`
  and `tests` globs.
- A test may belong to one component only. Overlap is a configuration error.
- `adapter` is `node`, `pytest`, `vitest`, `jest`, `playwright`, `dotnet`,
  `cargo`, `godot` or `command`.
- A `dotnet` component needs `project` (a project or solution path), a `cargo`
  component needs `project` (its `Cargo.toml`) and a `godot` component needs
  `project` (its `project.godot`). These commands run the project; selection
  only decides whether the component runs.
- A `command` component needs both `command` and `success_pattern`. A zero exit
  without the pattern is incomplete, not a pass. Components and static checks
  accept an optional non-empty `version_command` list for tool version probes.
- `static_checks` is optional. Each entry needs a unique `id`, a `category`, a
  non-empty `command` and non-empty `files` globs. `category` is `syntax`,
  `format`, `lint`, `typecheck`, `complexity` or `custom`. `parser` defaults to
  `location-lines`. The exact command token `{files}` expands to the matched
  changed files. Only commands written in the configuration run.
- `include` patterns must match at least one discovered test. A stale mapping
  is a configuration error.
- `mandatory_smoke` patterns must match at least one discovered test.
- Unknown keys, tabs, duplicate keys and unsupported YAML constructs are
  errors.
- Globs are repository-relative. `**` crosses directories; `*` and `?` do not.
- Files under `.nidarium-verify/` are local state and are not changes.

Use `fixtures` or component `fixtures` for shared test data. Files under a
test directory are inferred as fixtures too. A changed fixture selects the
tests that depend on it, or the owning component when no dependency is known.

### Full regression policy

`regression.schedule` and `regression.before_stable_release` are recorded in
the plan and evidence. The tool does not schedule jobs or authorize a release.
Use `--mode full` for a manual override. A scheduled full run that finds a
failure missed by affected selection should produce a regression case for the
selector rather than silently updating a baseline.

### Regression cases

A full-suite run can fail a test that affected selection did not run. Record
that test as a regression case so later selections include it:

```sh
nidarium-verify run --mode full
nidarium-verify regression add --test tests/price.test.js \
  --evidence .nidarium-verify/evidence.json \
  --reason "full suite failed while affected selection skipped this test"
nidarium-verify regression list
```

- Adapters record failed test names where the tool prints them: TAP titles,
  pytest `FAILED` lines, Vitest and Jest JSON, Playwright JSON, TRX test names,
  Cargo `FAILED` lines and JUnit cases. A count-only adapter reports none.
- `regression add` needs failed evidence from a full-suite run and evidence
  that selected the test. Name the test with `--test FILE`, or omit it when the
  evidence names exactly one failed test file; the command infers that file
  and reports the candidates when there are several. Node names carry the
  failed file from the TAP location when the runner prints it. Method names
  without a file, such as .NET test names, still need `--test`.
- The record holds the component, reason, time, evidence digest and the failed
  names reported for that component. It is stored in
  `.nidarium-verify/regression-cases.json`.
- A case whose test file was deleted stays in the record. The plan notes it
  and does not select it, and `regression list` marks it as missing. Remove the
  case or restore the test.
- Each case has a review date, 90 days after it is recorded or confirmed.
  `regression confirm --test FILE --days N` moves the date.
- Later affected and smoke selections add each case with the
  `regression-case` reason, even when no change selects that test. A due case
  still runs; the plan adds a note that it is due for review. `--mode full`
  already covers it.
- `regression remove --test FILE` deletes a case. A case for a test that no
  longer exists is a configuration error.
- The cases file is local state. It is outside the content digest and is not a
  workspace change. `doctor` reports the recorded case count and warns when
  the file is invalid.

## CLI and exit codes

| Command | Purpose |
| --- | --- |
| `init` | Write a conservative configuration from detected tests and the runner listed in `package.json`; runs no repository command |
| `doctor` | Read-only diagnostics for tools, expected tool versions, configuration, staged adapter support, tool drift, history and local state |
| `plan` | Dry-run selection; no tests execute. `--staged` reads the Git index only |
| `run` | Check expected tool versions, select, execute, write evidence and update the incremental snapshot on success. `--staged` runs Node, pytest, command, Vitest, Jest, Playwright, .NET, Cargo and Godot tests against a staged snapshot |
| `pre-commit` | Direct staged check: runs the same staged Node, pytest, command, Vitest, Jest, Playwright, .NET, Cargo and Godot check as `run --staged`. Developer feedback, not a merge gate |
| `hook install\|remove\|status` | Manage an optional Git pre-commit hook that calls `pre-commit`. Refuses to change a foreign hook. Developer feedback, not a merge gate |
| `explain --file FILE` | Show classification, mappings, dependents and selection, including recorded regression cases |
| `regression add\|list\|remove\|confirm` | Record, list, delete or review a full-suite failure that affected selection missed |
| `coverage import\|list\|remove` | Record which source files a test executed (from LCOV) so a change to one of them selects that test |
| `graphify import\|show\|remove` | Record Graphify edges that recommend extra tests; never replace a required check |
| `history [--limit N]` | List the recorded runs, newest last |
| `syntax [scope]` | Check changed `.js`, `.mjs` and `.cjs` files with `node --check`; no configuration needed. `--plan` lists the work without running commands. `--staged` checks a snapshot of the Git index |
| `static [scope]` | Run configured `static_checks` commands on matching changed files. `--plan` lists the work without running commands. `--staged` reads configuration and changed files from a snapshot of the Git index |
| `providers` | List the built-in provider declarations; runs no command |
| `verify-evidence --evidence FILE` | Recheck evidence against current content; staged evidence is checked against the current staged index; `--strict-tools` also compares resolved tools and the Python toolchain with the recorded identity |

| Exit code | Meaning |
| --- | --- |
| 0 | Success or no tests required |
| 1 | Internal error |
| 2 | No tests discovered unexpectedly |
| 3 | Selected tests failed or static findings were found |
| 4 | Invalid configuration, history or usage |
| 5 | Incomplete execution: timeout, missing runner or tool, unsupported scope, parser failure or no trustworthy summary |
| 6 | Stale evidence or workspace changed during execution |

Human output lists changes, selected and excluded counts, reasons and fallback
reasons. `--format json` returns the plan or evidence object. Identical plan
inputs produce identical JSON.

## Execution results

- `node`: runs `node --test` in chunks and requires a complete TAP summary.
- `pytest`: runs the interpreter with `-m pytest` or the configured command and
  requires a result summary. Exit code 5 means no tests were collected. A
  staged run uses the staged snapshot content and reads the interpreter from
  the worktree or host.
- `vitest`: runs the installed `node_modules/vitest` binary with the JSON
  reporter and reads the report file. A missing tool or report is `incomplete`.
  A staged run works on staged files and resolves the tool from worktree
  `node_modules`.
- `jest`: runs the installed `node_modules/jest` binary with `--json
  --runTestsByPath --ci` and reads the report file. A missing tool or report is
  `incomplete`. A staged run works on staged files and resolves the tool from
  worktree `node_modules`.
- `playwright`: runs the installed `node_modules/@playwright/test` binary with
  the JSON reporter and reads the report file. A missing tool or report is
  `incomplete`. Install browsers separately; the adapter does not. A staged run
  works on staged files and resolves the tool from worktree `node_modules`.
- `dotnet`: runs `dotnet test` on the component project with a TRX logger and
  counts the outcomes in the report. C# dependencies use a lexical scan of
  namespaces, `using` directives and declared type names. `ProjectReference`
  and solution projects add their sources. A staged run works on staged files,
  with the project path from the snapshot and the SDK command from
  `execution.dotnet`, `NIDARIUM_VERIFY_DOTNET` or `PATH`.
- `cargo`: runs `cargo test --manifest-path <Cargo.toml> --no-fail-fast` and
  sums the `test result:` lines. A missing cargo or summary is `incomplete`.
  Rust `mod` and `use` paths map to files, including `crate::`, `super::` and
  the crate name from `Cargo.toml`. An unresolved path expands to the
  component's tests.
- `godot`: runs Godot 4 headless with the GdUnit4 command tool and reads its
  JUnit report. Exit 101 (orphan nodes) is passed; 103, 104 and 105 are
  `incomplete`. GDScript `preload()`, `load()`, `extends` and `class_name`
  paths map to files below the Godot project. An unresolved path expands to
  the component's tests.
- `command`: runs a configured command once per component; an optional
  `{tests}` token expands the selected test files. The success pattern is
  required. A staged run executes the command in the staged snapshot with
  staged test paths; the executable comes from `PATH` or the host.

A timeout, a missing summary or a zero exit without required evidence is an
`incomplete` result. Test output is redacted with the existing `redactLog`
helper and bounded.

## Static syntax check (0.42.0)

The `syntax` command is the first static provider. It needs a Git repository but
no `nidarium-verify` configuration. It checks the changed `.js`, `.mjs` and
`.cjs` files in the chosen comparison scope with `node --check` and uses the
`node-syntax` provider (`node-syntax-error` parser, 30 second default timeout,
`--timeout` override).

```sh
nidarium-verify syntax --working-tree --format json
nidarium-verify syntax --base main
```

A clean run reports `passed` (exit 0). A changed `.jsx`, `.ts`, `.tsx`, `.mts`
or `.cts` file is listed in `unsupported`; when no findings or incomplete checks
exist, the status is `unsupported` (exit 5). No changed JavaScript files gives
`no-files` (exit 0). Deleted files are skipped.

A syntax error becomes a normalized finding (exit 3):

```json
{
  "provider": "node-syntax",
  "rule": "syntax-error",
  "severity": "error",
  "path": "src/bad.js",
  "range": {"start": {"line": 2, "column": 13}, "end": null},
  "message": "SyntaxError: Unexpected token ';'",
  "fingerprint": "sha256:..."
}
```

Explicit non-success outcomes keep a failed check from looking clean:
`missing-tool` when `node --check` cannot start, `parser-failure` when its
output has no parseable syntax error, and `incomplete` for a timeout or a
missing file (each exit 5). The JSON output lists `checked`, `unsupported`,
`findings` and `incomplete`. A finding is not a release decision.

## Configured static checks (0.43.0)

The `static` command runs the commands in the configuration key
`static_checks` on matching changed files. It needs a valid configuration with
at least one `static_checks` entry. The `configured-static` provider has a `file`
minimum safe scope, a 30 second default timeout and the `location-lines`
parser.

```sh
nidarium-verify static --working-tree --format json
nidarium-verify static --base main
```

Each check runs once with its `files` globs matched against non-deleted
changed files. The exact token `{files}` in `command` expands to those files.
A missing file is an `incomplete` entry. A command that does not use `{files}`
runs for the whole project when its globs match. The result records that scope
expansion in `scope_expansions[]` as `{check, reason}`.

`static --staged` (`0.54.0`) reads configuration and changed files from a
disposable snapshot of the full staged index, runs each check with the snapshot
as its working directory and reports repository-relative paths. Unstaged edits,
untracked files, `node_modules` and local state are absent from the snapshot. A
local script run by a check must be in the staged index or the command must be
on `PATH`. A `--baseline FILE` path is read from the worktree, and the
comparison uses the staged configuration digest.

The `location-lines` parser reads lines in the form `path:line:column: message`
or `path:line: message`. It normalizes a path under the repository root and
ignores other lines. Each finding uses the configured check `id` as `rule`, the
`configured-static` provider, severity `error` and a `fingerprint` from the
provider, rule, path and message. The JSON result also records
`config_sha256`.

```json
{
  "provider": "configured-static",
  "rule": "lint-js",
  "severity": "error",
  "path": "src/app.js",
  "range": {"start": {"line": 1, "column": 5}, "end": null},
  "message": "avoid BAD",
  "fingerprint": "sha256:..."
}
```

A clean run reports `passed` (exit 0) and no changed files reports `no-files`
(exit 0). Findings exit 3. When no configured check matches any changed file,
the changed paths are listed in `unsupported` and the status is `unsupported`
(exit 5). A command that cannot start is `missing-tool`; a nonzero exit without
parseable findings is `parser-failure`; a timeout or missing file is
`incomplete`. These exit 5. The JSON output lists `checked`, `tools`,
`unsupported`, `findings`, `incomplete` and `scope_expansions`. An incomplete entry has
`path`, `check`, `outcome` and `detail` (or `path: null` for a command-level
outcome).

This provider runs only commands written in the configuration. It does not
bundle a formatter, linter or type checker. Formatting, lint, type checking,
complexity and profile integration remain unverified for `REQ-VIMP-015`.

## Static check plans (0.44.0)

`syntax --plan` and `static --plan` list what the command would check without
running `node --check` or configured commands. `--plan` is valid only for
`syntax` and `static`; another command returns a usage error (exit 4).

`syntax --plan` returns schema `nidarium-verify-static-plan/v1` with `status`
(`planned`, `unsupported` or `no-files`), `files`, `missing` and `unsupported`.

`static --plan` needs a valid configuration. It returns the same schema with
`status`, `checks` (each has `id`, `category`, `command`, `files` and `missing`),
`unsupported` and `scope_expansions`. It records the same scope expansion as a
run when a command has no `{files}` token. It runs no version probes and has no
`tools` mapping; that mapping is in static run output only.

A plan runs no command, writes no evidence and exits 0 unless the configuration
or usage is invalid. A plan is not verification. Missing files stay in
`missing`; a later run reports them as incomplete.

## Baseline-aware findings (0.45.0 and 0.46.0)

`static --baseline FILE` compares findings with a saved `static --format json`
result, and `syntax --baseline FILE` compares findings with a saved `syntax
--format json` result (`0.46.0`). A compatible baseline has schema
`nidarium-verify-static/v1` and the same provider identity. A configured static
baseline must also have the same `config_sha256` and a recorded `tools` map.
Each baseline finding must name a check with a recorded tool identity. A
check that ran in both the baseline and the current run must have the same
tool identity (`name`, `version` and `source`); a missing map, invalid entry
or different shared-check identity is incompatible (0.75.0). A syntax
baseline has no configuration digest (`config_sha256: null`) and must match
the `analyzer` identity (`{id: "node", version}`) recorded by `syntax`
(0.47.0). A syntax baseline without an analyzer identity is incompatible. The tool only reads
the baseline file; it does not write or replace one. Keep the trusted copy
under owner control.

A compatible baseline classifies each finding as:

- `unchanged`: same provider, rule, path and message; line shifts do not matter.
- `worsened`: same finding with a higher severity (`error` over `warning`).
- `new`: no matching baseline finding.
- `resolved`: a baseline finding on a file that the run checked.
- `indeterminate`: a missing or incompatible baseline, a file the run did not
  check, or an incomplete scan.

Git rename information maps the old path to the new path. A changed
configuration digest, provider version or configured-check tool identity is
incompatible (0.75.0). Missing or
incompatible baselines make current findings `indeterminate` and exit 5.
The JSON result adds `baseline` (`nidarium-verify-baseline-comparison/v1`) with
`path`, `status`, `reason`, `sha256`, `config_sha256` and `classifications`.
Blocking policy remains with project configuration; classifications do not
change the exit code for a compatible baseline.

This is a partial step for `REQ-VIMP-016`. Node analyzer version matching is
covered for syntax baselines, and configured static baselines compare the
recorded tool identity for each check (0.75.0). A protected baseline capture
workflow and consumer blocking policy remain open. See
[ADR 0002](adr-0002-baseline-tool-identity.md).

## Evidence and local state

`run` writes `.nidarium-verify/evidence.json` unless `--no-report` is given.
Staged runs and `pre-commit` write `.nidarium-verify/evidence-staged.json` by
default, so they do not replace delivery or working-tree evidence in
`.nidarium-verify/evidence.json`. `--report FILE` writes another path for any
run. Evidence contains:

- comparison scope and delivery flag;
- commit and content digest before and after execution;
- for a staged run, a `snapshot` block with the tested staged index digest and
  file count;
- configuration path and SHA-256;
- changed files and every selection reason and fallback;
- execution status, per-component resolved tool identity (`tool: {name, version,
  source}`), counts, duration and bounded output;
- Node, Git, Python, platform, architecture and OS identity; Python also
  records its `source`.

Every run also appends one line to `.nidarium-verify/history.jsonl`
(`nidarium-verify-history/v1`): time, status, scope, commit, content digest,
configuration digest, selected and total counts, selection time, and the
evidence path and SHA-256 when evidence was written. The file is append-only
and is written while the run lock is held, so parallel runs cannot interleave. `history` lists it and
counts unreadable lines instead of failing. The text listing shows each run's
selection time in milliseconds, and the text listing shows each run's mode
(`affected`, `smoke` or `full`; `-` when absent). `doctor` reports the recorded run
count and warns when the file has unreadable lines. Nothing prunes it; the
consumer decides retention. It is local state, not signed evidence.

### Coverage map

`.nidarium-verify/coverage-map.json` (`nidarium-verify-coverage-map/v1`) maps a
test to the repository files it executed. Run one test with your coverage tool,
then `coverage import --test TESTFILE --lcov lcov.info` records the files whose
lines ran. A changed or renamed file in the map selects its tests with the rule
`coverage-map`. The map only adds tests: it never removes a test another rule
chose, it counts as a dependent for the no-dependents fallback, and the unknown
dependency fallbacks still apply. A mapped test that is no longer discovered is
noted and not selected. The plan reports the map path, digest and test count.
The tool does not run coverage or judge whether a map is current; the consumer
refreshes it. `doctor` reports the recorded test count and warns when the file
is invalid.

### Graphify recommendations

`.nidarium-verify/graphify-edges.json` (`nidarium-verify-graphify-edges/v1`)
holds edges `{from, to}` meaning `from` depends on `to`. `graphify import
--graph FILE` writes it from an edge list or a node-link graph (`nodes` with
`id` and `source_file`, plus `links`), keeping only edges between two distinct
repository files. A changed file recommends the tests that depend on it through
the edges, up to four steps away, with the rule `graphify-recommendation`.
Recommendations only add tests (`REQ-GRAPH-027`): they do not count as a
discovered dependent, so every fallback still applies, and they never remove or
replace a required check. The tool does not run Graphify; the node-link shape is
a best-effort reading, and the edge list is the stable contract. `doctor`
reports the recorded edge count and warns when the file is invalid.

The run is `stale-workspace` and exits 6 if the content digest changes during
execution, or if the staged index changes during a staged run. No incremental
snapshot is written. `verify-evidence` checks staged evidence against the
current staged index, so later unstaged edits keep it valid and a staged change
makes it stale. `doctor` reports `staged-evidence` and warns with
`stale-staged-evidence` in the same way. `doctor` also compares the resolved
tool name, version and source for each recorded component, and the Python
toolchain, with both evidence files. It warns with `tool-drift` when they
differ, when a recorded component is no longer in the configuration, or when
the Python toolchain differs. It reports an `ok` `tool-drift` line when they
match. `verify-evidence --strict-tools` rejects any evidence when the same
comparison finds drift; for staged evidence it uses the staged configuration
when the worktree configuration is absent. The default check does not compare
tools. See [evidence](test-impact-evidence.md).

## Limits

- The MVP selects at test-file granularity.
- The Node scanner is lexical and resolves relative imports only. Bare package
  imports are external. Path aliases are unresolved and trigger a component
  fallback.
- Python dependencies use the Python `ast` module. If no interpreter is found,
  Python files are marked dynamic and their components expand.
- C# dependencies are lexical. Reflection, dependency injection, XAML and
  package references are not followed; no edge means a component fallback.
- Rust dependencies are lexical. The scanner reads `mod` declarations and
  `use` paths, including `crate::`, `super::` and the crate name from
  `Cargo.toml`. Macros, generated code and conditional modules are not
  followed; no edge means a component fallback.
- GDScript dependencies are lexical. The scanner reads `preload()`, `load()`,
  `extends` and `class_name` references inside the Godot project that owns the
  script. Computed paths, `@export` scene links, autoloads and engine classes
  are not followed; no edge means a component fallback.
- There is no test-result cache, distributed execution, per-test selection,
  UI or MCP server. Coverage maps are consumer-supplied (see above).
- Graphify support is recommendation-only and reads an imported edge file; it
  does not run Graphify or replace a deterministic dependency.
- Selection targets five seconds for typical pilot repositories. Plan output,
  evidence and history record `selection_ms` so a pilot can measure it. This
  has not been measured on the pilots.
- The `--staged` scope reports staged index changes for `plan`, checks staged
  syntax for `syntax`, runs staged Node, pytest, command, Vitest, Jest,
  Playwright, .NET, Cargo and Godot tests for `run` and runs configured static
  checks on staged files for `static`; `pre-commit` runs that staged check
  directly and `hook` manages an optional Git pre-commit hook. Staged
  configuration and graph selection are covered for `plan --staged` and staged
  runs; staged scopes ignore worktree local selection state (regression cases,
  coverage map and Graphify edges). Baseline files, configured command
  executables, the .NET SDK, Cargo, Godot, worktree `node_modules` tools, and a
  Python interpreter or `.venv` inside the repository still come from the
  worktree or the host. Staged evidence records each component's resolved tool
  identity, but the staged digest covers only the Git index, not installed
  tools or dependencies. Cargo and .NET build
  output is rebuilt in the disposable snapshot. Staged execution covers every
  existing test adapter. Provider declarations state each adapter's staged
  capability (`staged: {supported, snapshot, host}`) with a closed token
  vocabulary, and staged runs reject a selected adapter that does not declare
  staged support. `plan --staged` and `doctor` report selected adapters without
  staged support, and the provider schema treats added fields as additive on
  v1 (`0.69.0`). Staged planning and runs also ignore worktree local selection
  state (`0.70.0`). `doctor` warns when resolved worktree tools differ from the
  last staged evidence, and `verify-evidence --strict-tools` rejects staged
  evidence on tool drift (`0.71.0`). Tool drift checks now cover both evidence
  files, tool source, the Python toolchain, removed components and staged
  evidence without a worktree configuration (`0.72.0`). Projects can declare
  expected tool versions in `tool_versions`; `doctor` checks them and runs
  stop with exit code 4 on a mismatch before execution (`0.73.0`). Expected
  versions and recorded tool identity cover `component:<id>` tools and
  `static:<id>` checks, including custom command executables and optional
  `version_command` probes (`0.74.0`). Configured static baselines also compare
recorded per-check tool identity and report findings as indeterminate on a
mismatch (`0.75.0`).

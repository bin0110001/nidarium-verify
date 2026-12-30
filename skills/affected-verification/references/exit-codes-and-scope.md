# Exit codes, scope and coverage

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Selected tests passed, or no tests were required by the selection |
| 1 | Internal error |
| 2 | No tests were discovered unexpectedly; investigate |
| 3 | A selected test failed |
| 4 | Invalid configuration, Git history or command usage |
| 5 | Execution was incomplete, timed out or produced no trustworthy summary |
| 6 | Evidence is stale or the workspace changed during execution |

A zero exit from the test runner is not enough. Check the evidence status.

## Scope flags

- `--working-tree` covers staged, unstaged and untracked changes. It is not a delivery claim.
- `--staged` reads the Git index against `HEAD` for `plan`, `syntax`, `run` and `static`. `plan --staged` reports staged changes and selects from staged configuration, tests and dependency graph. `syntax --staged` checks a safe snapshot of staged content. `run --staged` runs selected Node, pytest, command, Vitest, Jest, Playwright, .NET, Cargo and Godot adapter tests against a snapshot of the full staged index, using configuration, discovery and graph from that snapshot, and binds evidence to the staged snapshot digest. The Python interpreter, pytest module, .NET SDK, Cargo, Godot, configured command executables and worktree `node_modules` tools come from the worktree or host. Staged evidence records each executed component's resolved tool identity (`name`, `version`, `source`); the staged digest covers the Git index only. Cargo and .NET build output is rebuilt in the disposable snapshot. `static --staged` loads configuration and changed files from a snapshot of the full staged index and runs configured checks there. Unstaged edits cannot change selection, findings, hide or cause failures, and the worktree is not modified.
- `pre-commit` is the direct staged check and runs the same staged Node, pytest, command, Vitest, Jest, Playwright, .NET, Cargo and Godot check as `run --staged`. It rejects scope flags. A failed, incomplete or stale staged check prints the failed tests, the staged changes and the next step. A pre-commit check is developer feedback, not a merge gate.
- `hook install|remove|status` manages an optional Git pre-commit hook that calls `pre-commit`. It respects `core.hooksPath` and refuses to replace or remove a hook it did not install. Bypass it with `git commit --no-verify`.
- `--base REF` covers the merge base of `REF` and `HEAD` plus working-tree changes. Use it for the final task check.
- `--incremental` covers changes since the last successful snapshot. Never report it as delivery validation.
- `--mode full` is an explicit override. A configured full-suite trigger also selects everything.

## Coverage limits

- The configuration covers only the suites it lists. Browser, native, Rust and container suites usually sit outside it. Run their own commands when the change affects them, and say so in the report.
- The Node adapter selects test files, not individual test names.
- A change to a dependency manifest, lockfile, build script, container file, Compose file, schema, configuration or CI workflow can select the full suite by design. Read the plan before you call the scope unexpected.
- A passing affected run does not prove the complete suite is green. Never report it as a complete-suite result.

## Fallbacks

A fallback is a safety result, not a failure. It widens the selection when dependency evidence is uncertain. Read the fallback reason in the plan. If it is unexpected, inspect the dependency graph and configuration before editing validation policy.

## Evidence

`run` writes `.nidarium-verify/evidence.json` and updates `.nidarium-verify/snapshot.json` after a successful run. The evidence holds the selection reasons, executed tests, configuration digest, toolchain identity and a digest of the exact tested content. Add `.nidarium-verify/` to the repository ignore file. Staged runs and `pre-commit` write `.nidarium-verify/evidence-staged.json` by default, so they do not replace delivery evidence; `--report FILE` overrides the path for any run.

`run --staged` records a `snapshot` block with the tested staged index digest and a `tool` identity for each executed component. It does not update the incremental snapshot. `pre-commit` writes the same staged evidence. `verify-evidence` checks staged evidence against the current staged index and staged configuration content, so later unstaged edits do not invalidate it, but a staged change does.

A passing local run is evidence for the author. It is not permission to claim a required GitHub check passed; that status must come from the authorized verification boundary.

Report the path, the exit code and the evidence status together. A zero exit with a stale, incomplete or missing summary is not a pass.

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
- `--staged` reads the Git index against `HEAD` for `plan` and `syntax`. `plan --staged` reports staged changes. `syntax --staged` checks a safe snapshot of staged content, so unstaged edits cannot hide failures. It does not modify the worktree. `run` and `static` reject it.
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

`run` writes `.nidarium-verify/evidence.json` and updates `.nidarium-verify/snapshot.json` after a successful run. The evidence holds the selection reasons, executed tests, configuration digest, toolchain identity and a digest of the exact tested content. Add `.nidarium-verify/` to the repository ignore file.

A passing local run is evidence for the author. It is not permission to claim a required GitHub check passed; that status must come from the authorized verification boundary.

Report the path, the exit code and the evidence status together. A zero exit with a stale, incomplete or missing summary is not a pass.

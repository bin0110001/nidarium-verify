---
name: affected-verification
description: Select and run only the tests affected by a change with Nidarium Verify, then produce content-bound evidence. Use after editing code and before claiming a task complete.
---

# Affected verification

Use the standalone `nidarium-verify` command instead of running the whole test
suite after every edit. The command is deterministic and local. It needs no LLM
and no external service.

## Before you start

1. Find the project impact configuration: `nidarium-verify.yaml`,
   `.nidarium-verify.yaml`, `nidarium-verify.yml` or a JSON file with the same
   version 1 shape.
2. If the project has no configuration, do not invent one silently. Add one
   from [the configuration guide](../../docs/test-impact-analysis.md) and
   review the component, source and test globs with the repository owner.
3. Confirm that the command is the canonical one for this repository. The
   portable default is `nidarium-verify`; a checkout may expose it as
   `node <verify-checkout>/bin/nidarium-verify.js`.

## Default workflow

1. Make the requested change.
2. Run deterministic impact analysis:
   `nidarium-verify plan --working-tree`
3. Inspect the selected tests and every fallback reason. Do not continue while
   the scope is unexpected.
4. Run the selected tests: `nidarium-verify run --working-tree`.
5. Repair failures. Do not delete a selected test, weaken a glob, change
   the selection configuration, or edit evidence to obtain a pass.
6. Recalculate impact after every repair: repeat `plan` and `run`.
7. Before completion, run delivery-scope validation:
   `nidarium-verify run --base origin/main` (or the repository's target branch).
   Use `--mode full` only when policy requires it or when selection cannot be
   determined reliably.
8. Keep the written evidence and report its path and status.

## What the exit codes mean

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

## Scope rules

- `--working-tree` covers staged, unstaged and untracked changes. It is not a
  delivery claim.
- `--base REF` covers the merge base of `REF` and `HEAD` plus working-tree
  changes. Use it for the final task check.
- `--incremental` covers changes since the last successful snapshot. Never
  report it as delivery validation.
- `--mode full` is an explicit override. A configured full-suite trigger also
  selects everything.

## Fallbacks

A fallback is a safety result, not a failure of the tool. It increases the
selected tests when dependency evidence is uncertain. Read the fallback reason
in the plan. If the fallback is unexpected, inspect the dependency graph and
the configuration before editing validation policy.

## Evidence

`run` writes `.nidarium-verify/evidence.json` and updates
`.nidarium-verify/snapshot.json` after a successful run. The evidence contains
the selection reasons, executed tests, configuration digest, toolchain identity
and a digest of the exact tested content. Add the `.nidarium-verify/` directory
to the repository ignore file.

A passing local run is evidence for the author. It is not permission for the
authoring agent to claim a required GitHub check passed. That status must come
from the authorized verification boundary.

## Do not

- Run the full suite reflexively after a successful affected run.
- Remove or skip selected tests to make a run pass.
- Edit the selection configuration to hide a failing dependent test.
- Treat a timeout, missing summary or partially captured output as success.
- Reuse evidence from another workspace or another content digest.

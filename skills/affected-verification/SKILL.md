---
name: affected-verification
description: Selects and runs only the tests affected by a code change with Nidarium Verify, then writes content-bound evidence. Use after editing code and before claiming a task complete, or when the user asks to "run affected tests", "verify my change", "plan test impact" or "check what tests this change touches". Not for running a whole suite on request.
license: Apache-2.0
compatibility: Requires Node.js 22+ and Git on PATH, and a Git working tree with a version 1 nidarium-verify configuration. Needs a local shell (Claude Code or similar); no network or LLM.
metadata:
  version: 0.76.0
---

# Affected verification

Run the bundled CLI instead of the whole suite after every edit. It is deterministic and local.

In this file, `verify` means `node scripts/nidarium-verify.mjs`, with the path resolved against this skill's folder. Run it from the **target project's Git working tree**, not from the skill folder.

## Instructions

### Step 1: Find the configuration
Look for `nidarium-verify.yaml`, `.nidarium-verify.yaml`, `nidarium-verify.yml` or a JSON file of the same version 1 shape. If none exists, run `verify init` to generate a starting point and have the repository owner review its globs. Do not invent a configuration silently.

If the repository wraps the CLI in a reviewed alias (for example `npm run verify:affected:plan` and `npm run verify:affected`), use that alias and report which one you ran.

### Step 2: Plan
After making the change, run `verify plan --working-tree`. Read the selected tests and every fallback reason. Stop and investigate if the scope is unexpected.

### Step 3: Run
Run `verify run --working-tree`. On failure, repair the code and repeat `plan` and `run`. Never delete or skip a selected test, weaken a glob, change the selection configuration, or edit evidence to obtain a pass.

To check only staged content before a commit, use `verify pre-commit` (or `verify run --staged`) for Node, pytest, command, Vitest, Jest, Playwright, .NET, Cargo and Godot adapter components. `verify plan --staged` and staged runs read configuration, tests and the dependency graph from a snapshot of the Git index, so unstaged edits cannot change selection or hide a failure, and a failed check prints the failed tests and next step. To run configured static checks on staged content, use `verify static --staged`. It reads configuration and changed files from a snapshot of the Git index, so unstaged edits cannot change findings. Staged runs write `.nidarium-verify/evidence-staged.json` by default, so they do not replace delivery evidence in `.nidarium-verify/evidence.json`. Evidence from a staged run is checked against the current staged index, not the worktree. It records each executed component's resolved tool identity, while tools and installed dependencies outside the Git index come from the worktree or host. `doctor` warns when resolved tools or the Python toolchain differ from recorded evidence; `verify-evidence --strict-tools` rejects any evidence on tool or Python toolchain drift. Projects can declare expected tool versions in `tool_versions` for standard tools, `component:<id>` tools and `static:<id>` checks; `doctor` checks them and runs and `static` stop with exit code 4 on a mismatch before execution. A local pre-commit check is developer feedback, not a merge gate. To call it from Git, run `verify hook install`; remove it with `verify hook remove`. The hook can be bypassed with `git commit --no-verify`.

### Step 4: Delivery check
Before completion run `verify run --base origin/main` (or the repository's target branch). Use `--mode full` only when policy requires it or selection cannot be determined reliably.

### Step 5: Report
Report the evidence path, the exit code and the evidence status together. Exit 0 with stale, incomplete or missing evidence is not a pass.

## Reference

Read `references/exit-codes-and-scope.md` for exit codes, scope flags, coverage limits, fallbacks and evidence details.

## Common issues

- **`shared/scripts is missing`**: the skill was copied without its shared code. Install `shared/` and `skills/` together, side by side, from the Verify repository.
- **Exit 4**: configuration, Git history (shallow clone, missing base ref) or usage problem. Fix it; do not bypass it.
- **Exit 6**: the workspace changed during the run. Re-run `plan` and `run`.

## Do not

- Run the full suite reflexively after a successful affected run.
- Treat a timeout, missing summary or partial output as success.
- Reuse evidence from another workspace or content digest.
- Claim a required CI check passed on the strength of a local run.

# Requirement status

Checked 2026-12-19. This page records the state of every open requirement. It changes no requirement text, approval or acceptance.

Verify has 6 approved active requirements, all planned, and 0 verified, so 6 are outstanding. The deterministic scan also lists 14 existing records as unresolved because they carry no `APPROVAL` or `STATUS` metadata; the manual records below treat the 12 impact proposals and the two copied quality proposals as proposed. No requirement is accepted or verified.

| Set | State | Record |
| --- | --- | --- |
| Verify impact proposals (`REQ-VIMP-001` to `REQ-VIMP-012`) | Proposed; not accepted | [test-impact.sdoc](../requirements/test-impact.sdoc) |
| Standalone-expansion scope (`REQ-VIMP-013` to `REQ-VIMP-018`) | Scope approved for planning in dark mode on 2026-12-19; planned; not accepted or verified | [test-impact.sdoc](../requirements/test-impact.sdoc); [reconciliation](standalone-expansion-reconciliation.md) |
| Copied quality proposals (`REQ-QA-003`, `REQ-QA-008`) | Proposed, deferred from release; not accepted | [quality.sdoc](../requirements/quality.sdoc) |
| Pinned improvement reference (`REQ-CI-009`) | Proposed, deferred from release; reference only | [handoff](improvement-requirement-handoff.md) |
| Remaining candidates | Owned outside Verify | [ownership review](uid-ownership-review.md) |

## Open gaps

- `REQ-VIMP-001`, `REQ-VIMP-002`, `REQ-VIMP-003`, `REQ-VIMP-004`, `REQ-VIMP-006`, `REQ-VIMP-007`, `REQ-VIMP-008`, `REQ-VIMP-009`, `REQ-VIMP-012`: implemented in this checkout; only governance acceptance is open. No behavior gap is recorded in the [delivery record](test-impact-reconciliation.md).
- `REQ-VIMP-005`: a local pytest pilot passed on small synthetic projects in `src/` and flat layouts on 2026-12-11, and Vitest, Jest, Playwright, .NET, Rust Cargo and Godot/GdUnit adapters are implemented; the Tomefoundry/BookGenerator pilot and a large Python repository remain open.
- `REQ-VIMP-010`: the portable skill exists; adoption in a consumer repository is not observed.
- `REQ-VIMP-011`: no reporter. Status publication and signing are consumer policy, so define it at the authorized boundary or keep it deferred.
- `REQ-VIMP-013`: changed line ranges in plan `changes[]` (0.40.0) and a versioned shared impact representation in `plan.impact` (0.41.0) are implemented; provider adoption and static-provider consumption remain open; planned only, not verified.
- `REQ-VIMP-014`: provider declarations for the existing test adapters and two static providers exist (`providers` command, 0.39.0 and 0.43.0), both static providers plan without running commands (`--plan`, 0.44.0), and both static providers declare baseline support (`configured-static` in 0.45.0 and `node-syntax` in 0.46.0); provider-backed test planning, a shared provider contract, finding normalization and remaining static providers remain open; planned only, not verified.
- `REQ-VIMP-015`: `node-syntax` checks changed `.js`, `.mjs` and `.cjs` files with normalized findings and explicit non-success outcomes (`syntax`, 0.42.0), `configured-static` runs configured `static_checks` commands (`static`, 0.43.0), both support `--plan` (0.44.0) and emit finding fingerprints (0.45.0), and `syntax` records the Node analyzer version (0.47.0); bundled formatting, lint, type checking and complexity providers, and profile integration, remain open; planned only, not verified.
- `REQ-VIMP-016`: static findings include line-independent fingerprints, and `static --baseline FILE` compares findings with a saved static result as new, worsened, unchanged, resolved or indeterminate (`0.45.0`); `syntax --baseline FILE` does the same for node syntax findings (`0.46.0`). Rename matching, checked-scope resolution, configuration digest, provider invalidation and Node analyzer version matching for syntax baselines (`0.47.0`) are covered. A protected baseline capture workflow, tool-version identity for configured external tools, and consumer blocking policy remain open; planned only, not verified.
- `REQ-VIMP-017`: composable checks and profiles; planned only, not implemented.
- `REQ-VIMP-018`: `plan --staged` reads the Git index and reports staged changes against HEAD with ranges, without modifying the worktree (`0.48.0`). `syntax --staged` checks changed JavaScript files from a disposable snapshot of the Git index, so unstaged edits cannot mask or cause failures (`0.49.0`). `run --staged` runs selected Node adapter tests from a disposable snapshot of the full staged index and binds evidence to the staged snapshot digest, so unstaged edits cannot mask failures and a mid-run index change makes the evidence stale (`0.50.0`). `pre-commit` runs that staged check directly, rejects scope flags and is developer feedback, not a merge gate; human output from a failed, incomplete or stale staged check lists the failed tests or component, the staged changes and the next step (`0.51.0`). `hook install`, `hook remove` and `hook status` manage an optional Git pre-commit hook that calls `pre-commit`, refuse to change a foreign hook and treat the hook as developer feedback that `git commit --no-verify` can bypass (`0.52.0`). `plan --staged` and staged runs read configuration, test discovery and the dependency graph from the staged snapshot, so unstaged edits cannot change selection or invalidate staged evidence; local state such as regression cases, the coverage map and Graphify edges still comes from the worktree (`0.53.0`). `static --staged` reads configuration and changed files from a disposable snapshot of the full staged index and runs configured checks there, so unstaged edits and untracked files cannot change planned or checked files or findings; a baseline file and check commands or scripts still come from the worktree or host (`0.54.0`). Staged execution for other adapters remains open; planned only, not verified.
- `REQ-QA-003`: no implementation in this checkout; cross-provider scanner outcome policy is open.
- `REQ-QA-008`: the TAP parser names Node runner errors (`uncaughtException`, `unhandledRejection`, `hookFailed`) and covers cancellation and timeout; the rest of the requirement is open and proposed.

## Limits of this record

- The other 19 quality and artifact UIDs stay with their recorded external owners; the ownership review is the record.
- The 14 existing records (`REQ-VIMP-001` to `REQ-VIMP-012`, `REQ-QA-003`, `REQ-QA-008`) carry no `APPROVAL` or `STATUS` metadata, so a deterministic scan reports unresolved approval for each. The six new records carry metadata and count as planned.
- Open work is in the [backlog](backlog.md); backlog items are not requirement state.

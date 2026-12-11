# Extraction inventory

## Slice 3: command probe and required TAP entries (0.2.0)

The bounded synchronous command probe and required-test matcher are copied from Nidarium `scripts/verify-local.js` at `dec2e64`. `node shared/scripts/check-command-provenance.js <source-root>` verifies both function bodies against that Git revision. The caller supplies the environment, timeout and optional shell and receives the original Node process result; Verify does not choose prerequisites, retry, redact outputs, execute a full suite automatically or decide a release. `tapProblems` preserves the existing required-test matching and missing/failure/skip reporting. Nidarium retains PostgreSQL fixture cleanup, StrictDoc and Podman policies, orchestration and release authority. Compatibility is through `@nidarium/verify/command-check/v1`; rollback restores the two original helpers and prior package pin together.

- Source repository: Nidarium.
- Frozen source revision: `8cea5d6f09716850c87401f44365d7bb27512e6d`.

## Slice 1: Node TAP summary parser (EX-B06)

- Source module: `scripts/verify-local.js`, functions `tapCount`, `tapCancelled`, `summarizeNodeSuite`, and `interruption`.
- Destination module: `shared/scripts/node-tap-summary.js`.
- Test source: pure summary/interruption cases from `test/verify-local.test.js`, copied to `test/node-tap-summary.test.js`.
- External dependencies: none.
- UID ownership review assigns REQ-QA-008 to Verify and copies its exact proposed statement. The parser covers Node cancellation/timeouts but does not claim the full requirement is implemented or accepted.

## Slice 2: release SBOM and provenance builder

- Source module: `src/release-sbom.js`; source helper `redactLog` in `src/logging.js`.
- Destination modules: `shared/scripts/release-sbom.js`, `shared/scripts/log-redaction.js` (exact helper copy only).
- Source tests: `test/release-sbom.test.js` (3/3 pass against the frozen source). Destination tests retain the same behavior scenarios using a small synthetic npm lockfile fixture.
- Runtime dependencies: Node built-ins `crypto`; no external packages. The `redactLog` helper has no dependencies.
- Coverage: npm lockfile component extraction and SRI hash conversion; container image pin classification; deterministic CycloneDX 1.5 generation; digest verification; URL credential and configured-env secret redaction.
- Related requirements named by source tests: REQ-DEPLOY-006, REQ-QA-004 and REQ-IDN-029. These are context for this utility only; this slice does not claim to fulfill those complete requirements. REQ-QA-004 remains canonically owned by Nidarium.
- Excluded: release-candidate policy/gates, installation/deployment behavior, general logging, publication bundle scanning, evidence registry, orchestration, persistence and history.

Nidarium now consumes the local package through compatibility entrypoints and retains operational and release authority. See migration.md for the current rollback boundary; no publication or state transfer has occurred. Source checkout lacks a root LICENSE file, so no license was selected for this unpublished prototype. Do not redistribute or publish until the owner resolves licensing.

UID routing for the quality and artifact candidate sets is recorded in [the ownership review](uid-ownership-review.md), checked against the pinned source with `node shared/scripts/check-requirement-handoff.js D:/Projects/Nidarium`.

## Suite output capture

`captureSuite` is transferred exactly from Nidarium `479f4104f53d9b029ffafa7deeaf4346e307e2cd` and added to `@nidarium/verify/command-check/v1`. It streams child stdout and stderr to a newly created file and records exit status, signal and error code in a companion file. The caller owns the output path, redaction, lifecycle, fixture policy and release decision; partial TAP survives an interrupted caller but a missing exit file is not success. Focused tests preserve failure and timeout behavior.


File-backed process logging and log-tail helpers are transferred from Nidarium `08ef0c9` through `@nidarium/verify/command-check/v1`. Callers retain fixture lifecycle, output confidentiality and release policy. The destination checks append, command errors, timeouts and missing logs; no verification authority moves.

## Cargo discovery

The candidate order and version-probe semantics of Nidarium `scripts/verify-local.js` at `5d17aa2d` are exposed by `tool-discovery/v1` with injectable environment, home, platform and probe. Nidarium retains Rust commands, fixture orchestration and gate decisions. Tests cover both executable names, missing candidates and first-success selection; they do not establish that a real Rust toolchain is installed.

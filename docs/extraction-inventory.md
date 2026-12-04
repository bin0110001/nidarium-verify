# Extraction inventory

- Source repository: Nidarium.
- Frozen source revision: `8cea5d6f09716850c87401f44365d7bb27512e6d`.

## Slice 1: Node TAP summary parser (EX-B06)

- Source module: `scripts/verify-local.js`, functions `tapCount`, `tapCancelled`, `summarizeNodeSuite`, and `interruption`.
- Destination module: `src/node-tap-summary.js`.
- Test source: pure summary/interruption cases from `test/verify-local.test.js`, copied to `test/node-tap-summary.test.js`.
- External dependencies: none.
- Source-associated requirement: REQ-QA-008 is linked only as related context, not claimed fulfilled.

## Slice 2: release SBOM and provenance builder

- Source module: `src/release-sbom.js`; source helper `redactLog` in `src/logging.js`.
- Destination modules: `src/release-sbom.js`, `src/log-redaction.js` (exact helper copy only).
- Source tests: `test/release-sbom.test.js` (3/3 pass against the frozen source). Destination tests retain the same behavior scenarios using a small synthetic npm lockfile fixture.
- Runtime dependencies: Node built-ins `crypto`; no external packages. The `redactLog` helper has no dependencies.
- Coverage: npm lockfile component extraction and SRI hash conversion; container image pin classification; deterministic CycloneDX 1.5 generation; digest verification; URL credential and configured-env secret redaction.
- Related requirements named by source tests: REQ-DEPLOY-006, REQ-QA-004 and REQ-IDN-029. These are context for this utility only; this slice does not claim to fulfill those complete requirements or establish their acceptance.
- Excluded: release-candidate policy/gates, installation/deployment behavior, general logging, publication bundle scanning, evidence registry, orchestration, persistence and history.

Nidarium remains the live owner of both slices and all consumers. These private local copies have no consumer adapter, published package or state transfer. Rollback is to keep using the unchanged Nidarium source implementation; no authority has moved. Source checkout lacks a root LICENSE file, so no license was selected for this unpublished prototype. Do not redistribute or publish until the owner resolves licensing.

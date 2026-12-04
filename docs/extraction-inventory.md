# Extraction inventory

- Source repository: Nidarium.
- Frozen source revision: `8cea5d6f09716850c87401f44365d7bb27512e6d`.
- Source module: `scripts/verify-local.js`, functions `tapCount`, `tapCancelled`, `summarizeNodeSuite`, and `interruption`.
- Destination module: `src/node-tap-summary.js`.
- Test source: pure summary/interruption cases from `test/verify-local.test.js`, copied to `test/node-tap-summary.test.js`.
- External dependencies: none.
- Not included: host/DB orchestration, disposable fixture management, Podman and StrictDoc checks, release scanner/SBOM, policy, artifact evidence and history.
- Source-associated requirement: REQ-QA-008 is linked only as related context, not claimed fulfilled.
- Nidarium remains the live implementation owner. This local prototype is unpublished and has no Nidarium consumer.
- Ledger bundle: EX-B06.

- Source checkout contains no root LICENSE file; no license was selected for this private local copy. Do not redistribute or publish until the owner resolves licensing.

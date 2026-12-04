# Nidarium Verify

Private, unpublished local extraction prototype for the pure Node TAP summary parser used by Nidarium's local verification harness. This is a library slice, not a standalone verification service or release gate.

## Current slice

`src/node-tap-summary.js` parses Node's TAP summary, detects named per-test timeout/cancellation entries, reconciles cancellation counts and marks incomplete or nonzero runs as failed. It is copied from `scripts/verify-local.js` at Nidarium source revision `8cea5d6f09716850c87401f44365d7bb27512e6d`. Focused tests are copied from the pure parser cases in `test/verify-local.test.js`.

Run `npm test` with Node 22 or newer. Host lifecycle orchestration, PostgreSQL fixture ownership, Podman checks, StrictDoc integration checks, release policy, evidence registration and history remain in Nidarium. See [source inventory](docs/extraction-inventory.md) and [requirement continuity](docs/requirements-index.md).

## Remaining work

- Add contract and consumer tests before integrating this parser into any destination API.
- Extract and test check execution, result normalization, release scanning, and evidence recording separately.
- Do not claim a generalized history service or a TableFlux profile; neither was verified in this slice.
- Preserve the existing Nidarium CLI as fallback until an adapter parity gate is met.

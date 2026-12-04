# ADR 0001: extract the TAP result summarizer first

- Status: Proposed for owner review; no release-gate authority change.
- Source baseline: Nidarium `8cea5d6f09716850c87401f44365d7bb27512e6d`.

## Context

Nidarium's `scripts/verify-local.js` combines test-result parsing with host-specific PostgreSQL setup/cleanup, optional Podman checks, StrictDoc checks and factory release evidence. These boundaries should not move as one unit.

## Decision

Extract only the pure TAP summary and interruption helpers with their deterministic unit tests. Keep execution orchestration and factory policy in Nidarium.

## Consequences

The parser can be tested without a host service or runtime dependency. The destination does not yet execute checks, register evidence or make release decisions. Nidarium remains rollback and production behavior owner. Broader extraction needs separately tested contracts and adapters.

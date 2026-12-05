# Architecture and authority

The package offers in-process Node helpers with versioned export paths. Nidarium composes them through scripts/verify-local.js, scripts/secret-scan.js and release compatibility entrypoints. Nidarium chooses checks, fixture lifecycles, scan triage, evidence and release policy. PostgreSQL fixture helpers are limited to disposable local clusters; externally supplied database URLs are not disposable by assumption.

The original TAP boundary decision is in adr-0001-tap-summary.md. Later utility slices are documented in extraction-inventory.md and README.md. No standalone service, persistent evidence store, remote runner or runtime-authority transfer is established.

The opt-in standalone Node TAP command composes existing capture, summary and required-case helpers. The operator selects the command and protects the output; no shell, release policy or persistent evidence service is introduced.

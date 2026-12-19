# Architecture and authority

The impact engine is a set of pure modules plus a CLI under `shared/scripts/impact/` and `shared/scripts/nidarium-verify.js`. Git scopes feed a project configuration, component discovery, a dependency graph, a deterministic selector, language adapters and a result runner. Evidence binds the selection policy, toolchain and exact content digest. The only local state is `.nidarium-verify/evidence.json`, `.nidarium-verify/snapshot.json` and `.nidarium-verify/regression-cases.json`; there is no daemon or database. Release policy and required-check authority stay with the consumer. Plan output includes a versioned impact representation (`nidarium-verify-impact/v1`) built from the change set, graph and components alone. See [test impact analysis](test-impact-analysis.md) and [evidence](test-impact-evidence.md).

The package offers in-process Node helpers with versioned export paths. Nidarium composes them through scripts/verify-local.js, scripts/secret-scan.js and release compatibility entrypoints. Nidarium chooses checks, fixture lifecycles, scan triage, evidence and release policy. PostgreSQL fixture helpers are limited to disposable local clusters; externally supplied database URLs are not disposable by assumption.

The original TAP boundary decision is in adr-0001-tap-summary.md. Later utility slices are documented in extraction-inventory.md and README.md. No standalone service, persistent evidence store, remote runner or runtime-authority transfer is established.

The opt-in standalone Node TAP command composes existing capture, summary and required-case helpers. The operator selects the command and protects the output; no shell, release policy or persistent evidence service is introduced.

Static checks are separate opt-in commands. `syntax` checks changed JavaScript files with `node --check`. `static` runs explicitly configured `static_checks` commands on matching changed files. `--plan` lists their work without running commands. `static --baseline` compares normalized findings with a saved static JSON result and classifies them against its provider and configuration digest. Neither changes test selection or evidence.

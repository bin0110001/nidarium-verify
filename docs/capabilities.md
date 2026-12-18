# Current capabilities

[Active gate sharing v1](in-flight.md) shares running checks for independently authorized, identical immutable inputs. The host supplies approved definitions, execution handles and freshness limits. Results are local to each request.

`impact/v1` provides deterministic change-aware test selection and local execution through the `nidarium-verify` CLI. It supports working-tree, delivery merge-base and incremental scopes; Node/TypeScript, Python AST, lexical C#, lexical Rust and lexical GDScript dependencies; Node test, pytest, Vitest, Jest, Playwright, .NET, Rust Cargo, Godot/GdUnit and configured command adapters; explicit mappings, mandatory smoke tests and conservative fallbacks; and content-bound evidence. Adapters record failed test names where the tool prints them. A failed full-suite run can be recorded as a regression case, and later affected or smoke selections include it. A case carries a review date; a due case still runs and the plan notes it. It is a local CLI/library. `init` writes a conservative configuration and runs no repository command; `doctor` reports read-only setup diagnostics. Status publication and evidence signing are not implemented; the consumer reports its own check. Nidarium retains release policy, required-check authority and merge gates. See [the guide](test-impact-analysis.md) and [reconciliation](test-impact-reconciliation.md).

The private package supplies TAP result summarization, bounded command probes and file-backed capture, repository and Git pattern scanning, npm SBOM/provenance generation, and disposable PostgreSQL fixture helpers. See README.md and package.json for actual versioned exports. Callers choose commands, fixtures, secret handling and policy; a passing parser or pattern scan is not a release decision or proof of safety.

[Scanner and runner outcomes v1](outcomes.md) classifies normalized reports under host-supplied policy. The local implementation covers REQ-QA-003 and REQ-QA-008 at the library boundary. The [ownership records](requirements-index.md) and [REQ-CI-009 handoff](improvement-requirement-handoff.md) retain their original scope.

`tool-discovery/v1` selects the first usable Cargo candidate using the caller’s environment and bounded version probe; it does not run a verification suite or make a release decision.

The standalone `nidarium-verify-tap` command captures an explicitly selected Node TAP check and reports process and required-case outcomes. It is not a release gate or evidence authority; see [usage and limits](standalone-tap.md).

The [bounded JSON worker](json-worker-v1.md) runs a caller-selected subprocess with output and time bounds. The caller owns environment, authorization, result validation and policy.

The impact MVP is tested on synthetic Git repositories. The Tomefoundry pilot, a large Python repository, performance savings and any replacement of a required GitHub check remain unverified. `REQ-VIMP-001` to `REQ-VIMP-012` are proposed, not accepted; see [requirement status](requirements-status.md).

[Paired gate validation](gate-pair.md) checks independent candidate and integration observations against the current base, exact trees and trusted plans. Host authentication and release policy remain external.

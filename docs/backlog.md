# Backlog

These are work items, not requirement records. Requirement state is in [requirement status](requirements-status.md).

- Extend Pilot 1 on Nidarium: the baseline and the logging fault are recorded in the delivery record. Measure selection and execution savings against the targets, and keep delivery scope separate from incremental runs.
- Run Pilot 2 on Tomefoundry/BookGenerator: Python and browser tests, database and shared fixtures, explicit template and asset mappings, agent skill adoption and measured savings.
- Graphify-backed dependencies: a recommendation-only edge import is implemented (0.31.0). Generating the graph and agreeing the node-link shape with the Graphify owner remain open.
- Demonstrate a trusted verification producer and GitHub status replacement for one pilot before proposing any branch-protection change.
- Measure selection latency against the five-second target and the 70% reduction target on pilot repositories; record false negatives and fallbacks.
- Run a large Python repository and the Tomefoundry/BookGenerator pytest pilot. Small local pytest pilots in `src/` and flat layouts passed on 2026-12-11, including interpreter and module-root checks.

- Preserve source check coverage and required-case semantics while extracting independent utilities from Nidarium's EX-03-A bundle.
- General check orchestration, structured evidence and history, and a TableFlux profile remain unverified or absent; do not represent these as implemented.
- Implement the planned verification scope `REQ-VIMP-013` to `REQ-VIMP-018`: shared impact representation, provider contract, static providers, baseline-aware findings, composable profiles and staged-content validation. Provider declarations for the existing test adapters and two static providers (0.39.0 and 0.43.0), changed line ranges in plan output (0.40.0), the versioned impact representation `plan.impact` (0.41.0), the `node-syntax` static provider (`syntax`, 0.42.0), the `configured-static` provider (`static`, 0.43.0), static check plans (`--plan`, 0.44.0), baseline comparison for configured static findings (`static --baseline`, 0.45.0), syntax baseline comparison (`syntax --baseline`, 0.46.0), Node analyzer version matching in syntax baselines (0.47.0), read-only staged index reporting for `plan` (`--staged`, 0.48.0), staged syntax validation from a disposable index snapshot (`syntax --staged`, 0.49.0) and staged Node test execution with snapshot-bound evidence (`run --staged`, 0.50.0) a direct `pre-commit` staged check with failure guidance (`pre-commit`, 0.51.0) optional Git pre-commit hook management (`hook`, 0.52.0) staged configuration, discovery and graph selection from the staged snapshot (`plan --staged`, `run --staged`, 0.53.0) and staged static checks from the staged snapshot (`static --staged`, 0.54.0) are implemented; the rest is not implemented. See [requirement status](requirements-status.md).
- Explore portable process/tool discovery only under docs/agent-next-task.md; callers retain command choice, reporting and release policy.
- Verify a clean packed install outside Nidarium as part of release preparation: a local check is in `test/packed-install.test.js` (0.38.0). Publishing and release preparation remain open.
- Resolve distribution, licensing and release ownership before publishing. Requirement acceptance is separate from implementation.

- Test adapters cover Node TAP, pytest, Vitest, Jest, Playwright, .NET TRX, Rust Cargo, Godot/GdUnit JUnit and configured commands. Local run history (append-only, under the run lock) and a consumer-supplied coverage map are implemented. Signed or consumer-owned evidence history, and release policy, remain open. Graphify support is a recommendation-only edge import (REQ-GRAPH-027).

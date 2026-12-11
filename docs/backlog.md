# Backlog

These are work items, not requirement records. Requirement state is in [requirement status](requirements-status.md).

- Extend Pilot 1 on Nidarium: the baseline and the logging fault are recorded in the delivery record. Measure selection and execution savings against the targets, and keep delivery scope separate from incremental runs.
- Run Pilot 2 on Tomefoundry/BookGenerator: Python and browser tests, database and shared fixtures, explicit template and asset mappings, agent skill adoption and measured savings.
- Add a Graphify-backed dependency provider as an optional evidence source, never as a substitute for required checks (REQ-GRAPH-027).
- Demonstrate a trusted verification producer and GitHub status replacement for one pilot before proposing any branch-protection change.
- Measure selection latency against the five-second target and the 70% reduction target on pilot repositories; record false negatives and fallbacks.
- Run a large Python repository and the Tomefoundry/BookGenerator pytest pilot. Small local pytest pilots in `src/` and flat layouts passed on 2026-12-11, including interpreter and module-root checks.

- Preserve source check coverage and required-case semantics while extracting independent utilities from Nidarium's EX-03-A bundle.
- General check orchestration, structured evidence and history, and a TableFlux profile remain unverified or absent; do not represent these as implemented.
- Explore portable process/tool discovery only under docs/agent-next-task.md; callers retain command choice, reporting and release policy.
- Resolve distribution, licensing and release ownership before publishing. Requirement acceptance is separate from implementation.

- Test adapters cover Node TAP, pytest, Vitest, Jest, Playwright, .NET TRX, Rust Cargo, Godot/GdUnit JUnit and configured commands. Durable evidence history, multi-process output ownership, Graphify-backed dependencies, coverage mapping and release policy remain open.

# Scoped next task: portable tool discovery

Base: Verify 0c991ebcd45b0c8f683cb2b8cae3ff13218bc4a3; source: Nidarium 8e9413a0 (confirm both Git states before starting). Destination: this checkout. Owned paths: a new src tool-discovery module, its tests, package export and local documentation only. The Nidarium integration owner controls root scripts, package archives, lockfiles and rollout records.

Trace Nidarium scripts/verify-local.js findCargo and its callers. Preserve explicit CARGO, PATH cargo, CARGO_HOME and home-directory candidate order, Windows executable naming, probe arguments, timeout, first-success selection and null when unavailable. Do not invoke a full suite, add a new release gate, change secrets or assume a supplied database is disposable. Use injected platform, environment, home and probe inputs to exercise deterministic Windows and POSIX cases without launching cargo. Keep command selection and release policy with the consumer.

Relevant ownership: EX-B06 / EX-03-A; REQ-QA-008 remains proposed and deferred, and REQ-CI-009 is a pinned proposed reference. This is a preservation slice, not acceptance. Run the focused destination tests while editing, then npm test and both requirement handoff checks with the pinned source available. Hand back the source and destination revisions, changed exports, focused and native results, known differences and rollback. Root integration requires consumer tests, a clean archive install and provenance before replacing its current helper.

Status: the scoped local package transfer is implemented in 0.9.0; integration evidence and a new task should be recorded by the Nidarium integration owner. The 0.13.0 impact MVP is implemented in this checkout. Nidarium Pilot 1 is complete and recorded in that repository; the next pilot is Tomefoundry/BookGenerator, not another extraction slice.

The 0.10.0 standalone Node TAP command is implemented and tested separately; the next implementation task should be scoped from the remaining backlog with the integration owner. Do not treat this historical tool-discovery task as pending.

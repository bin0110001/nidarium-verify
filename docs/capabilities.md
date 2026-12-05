# Current capabilities

The private package supplies TAP result summarization, bounded command probes and file-backed capture, repository and Git pattern scanning, npm SBOM/provenance generation, and disposable PostgreSQL fixture helpers. See README.md and package.json for actual versioned exports. Callers choose commands, fixtures, secret handling and policy; a passing parser or pattern scan is not a release decision or proof of safety.

REQ-QA-003 and REQ-QA-008 are copied proposed, release-deferred statements; REQ-CI-009 is a pinned proposed reference. Other candidate requirements remain with their recorded owners. See requirements-index.md and improvement-requirement-handoff.md; these records do not claim fulfillment or change acceptance.

`tool-discovery/v1` selects the first usable Cargo candidate using the caller’s environment and bounded version probe; it does not run a verification suite or make a release decision.

The standalone `nidarium-verify-tap` command captures an explicitly selected Node TAP check and reports process and required-case outcomes. It is not a release gate or evidence authority; see [usage and limits](standalone-tap.md).

The [bounded JSON worker](json-worker-v1.md) runs a caller-selected subprocess with output and time bounds. The caller owns environment, authorization, result validation and policy.

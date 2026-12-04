# Requirement continuity index

Source baseline: Nidarium `8cea5d6f09716850c87401f44365d7bb27512e6d`. Canonical requirement statements and acceptance remain in Nidarium. The [UID ownership review](uid-ownership-review.md) records decisions for all 21 candidates in `requirements/quality.sdoc` and `requirements/artifacts.sdoc`, including source statement hashes, acceptance/evidence provenance, relation targets and explicit external owners.

| UID | Canonical owner | Source/status | Relation to extracted slices |
| --- | --- | --- | --- |
| REQ-QA-003 | Nidarium Verify | `requirements/quality.sdoc`, Proposed, deferred from release | Exact source statement copied as an ownership handoff. Verify owns normalized check/scanner execution outcomes; existing scanner behavior is partial and does not satisfy the complete requirement. Relates to REQ-TEL-009 metric semantics. |
| REQ-QA-008 | Nidarium Verify | `requirements/quality.sdoc`, Proposed, deferred from release | Exact source statement copied as an ownership handoff. TAP parser covers Node cancellation/timeouts and interruption, but full structured policy for unusual runners remains unimplemented. |
| REQ-QA-004 | Nidarium | `requirements/quality.sdoc`, Proposed, deferred from release | The SBOM source test mentions this UID as adjacent verification context. Review composition, repair flow and the release quality gate remain Nidarium-owned. |
| REQ-DEPLOY-006 | Nidarium | `requirements/factory.sdoc`, Accepted, deferred from release | Named by source SBOM tests as context for component provenance and image-pin reporting. The SBOM utility does not implement the complete component lifecycle requirement. |
| REQ-IDN-029 | Nidarium | `requirements/identity.sdoc`, Accepted | Named by source SBOM tests for credential redaction in provenance output. The local helper covers this use only, not the complete requirement. |

No requirement wording or acceptance record is changed. All other candidate UIDs remain with their explicit owner in the UID ownership review and Nidarium extraction ledger. No copied statement is marked accepted by this project.

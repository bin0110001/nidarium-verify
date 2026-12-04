# Requirement continuity index

Source baseline: Nidarium `8cea5d6f09716850c87401f44365d7bb27512e6d`. Canonical requirement statements and acceptance remain in Nidarium.

| UID | Canonical source | Relation to extracted slices |
| --- | --- | --- |
| REQ-QA-008 | Nidarium `requirements/quality.sdoc` | Related verification concern: TAP parser recognizes timeout and cancellation failures. The slice does not implement the full requirement or establish accepted status. |
| REQ-DEPLOY-006 | Nidarium `requirements/deployment.sdoc` | Named by source SBOM tests as context for component provenance and image pin reporting. The SBOM utility does not implement the complete deployment requirement. |
| REQ-QA-004 | Nidarium `requirements/quality.sdoc` | Named by source SBOM tests as context for deterministic verification evidence. The utility does not implement the full requirement. |
| REQ-IDN-029 | Nidarium `requirements/identity.sdoc` | Named by source SBOM tests for credential redaction in provenance output. The local helper covers this SBOM use only, not the complete requirement. |

No requirement wording or acceptance record is copied or changed. Other Verify-related requirements remain routed by Nidarium's extraction ledger; host checks, release policy, evidence linking, publication scan and artifacts remain factory-owned until each is separately traced.

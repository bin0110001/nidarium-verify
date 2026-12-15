# Requirement status

Checked 2026-12-11. This page records the state of every open requirement. It changes no requirement text, approval or acceptance.

Verify has no approved active requirements. The documentation standard counts outstanding work as approved active minus verified, so the total is not applicable, not zero and not 100%. Every open item is proposed:

| Set | State | Record |
| --- | --- | --- |
| [REQ-AW-VERIFY](../requirements/test-impact.sdoc) | Proposed, local fixture scope only | [Gate evidence](test-impact-evidence.md#portable-gate-evidence), [tests](../test/gate-evidence.test.js). Host adapter and trust remain external. |
| Verify impact proposals | Proposed; not accepted | [test-impact.sdoc](../requirements/test-impact.sdoc) |
| Copied quality proposals (`REQ-QA-003`, `REQ-QA-008`) | Proposed, deferred from release; not accepted | [quality.sdoc](../requirements/quality.sdoc) |
| Pinned improvement reference (`REQ-CI-009`) | Proposed, deferred from release; reference only | [handoff](improvement-requirement-handoff.md) |
| Remaining candidates | Owned outside Verify | [ownership review](uid-ownership-review.md) |

## Open gaps

- `REQ-VIMP-001`, `REQ-VIMP-002`, `REQ-VIMP-003`, `REQ-VIMP-004`, `REQ-VIMP-006`, `REQ-VIMP-007`, `REQ-VIMP-008`, `REQ-VIMP-009`, `REQ-VIMP-012`: implemented in this checkout; only governance acceptance is open. No behavior gap is recorded in the [delivery record](test-impact-reconciliation.md).
- `REQ-VIMP-005`: a local pytest pilot passed on small synthetic projects in `src/` and flat layouts on 2026-12-11, and Vitest, Jest, Playwright, .NET, Rust Cargo and Godot/GdUnit adapters are implemented; the Tomefoundry/BookGenerator pilot and a large Python repository remain open.
- `REQ-VIMP-010`: the portable skill exists; adoption in a consumer repository is not observed.
- `REQ-VIMP-011`: no reporter. Status publication and signing are consumer policy, so define it at the authorized boundary or keep it deferred.
- `REQ-QA-003`: no implementation in this checkout; cross-provider scanner outcome policy is open.
- `REQ-QA-008`: the TAP parser covers Node cancellation, timeout and interruption; other runner errors are open.

## Limits of this record

- The other 19 quality and artifact UIDs stay with their recorded external owners; the ownership review is the record.
- The requirement files carry no `APPROVAL` or `STATUS` metadata, so a deterministic scan reports unresolved approval for every record.
- Open work is in the [backlog](backlog.md); backlog items are not requirement state.

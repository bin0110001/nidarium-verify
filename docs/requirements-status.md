# Requirement status

Previous review 2026-12-11. This page records the state of every open requirement. It changes no requirement text, approval or acceptance.

The local requirement records carry no approval fields. The documentation standard counts outstanding work as approved active minus verified, so the total is not applicable, not zero and not 100%. The table reflects the local metadata.

| Set | State | Record |
| --- | --- | --- |
| [REQ-AUTO-PROFILE-001 and REQ-AUTO-PROFILE-002](../requirements/autonomy.sdoc) | Implemented locally in [in-flight/v1](in-flight.md). Host integration remains external. | [Verification coverage](in-flight.md#verification-coverage) and [tests](../test/in-flight.test.js) |
| [REQ-AW-VERIFY](../requirements/test-impact.sdoc) | Local paired validation authorized. Host integration remains external. | [Paired evidence](gate-pair.md), [gate evidence](test-impact-evidence.md#portable-gate-evidence), [tests](../test/gate-evidence.test.js). |
| Verify impact proposals | Proposed; not accepted | [test-impact.sdoc](../requirements/test-impact.sdoc) |
| Copied quality proposals (`REQ-QA-003`, `REQ-QA-008`) | Local implementation authorized. Release remains deferred. | [quality.sdoc](../requirements/quality.sdoc) |
| Pinned improvement reference (`REQ-CI-009`) | Proposed, deferred from release; reference only | [handoff](improvement-requirement-handoff.md) |
| Remaining candidates | Owned outside Verify | [ownership review](uid-ownership-review.md) |

## Paired verification scope

The owner authorized local implementation of the following criterion under
`REQ-AW-VERIFY`.

> The independent verifier shall validate separate candidate and integration observations against the current resolved base, exact tested trees and trusted gate plan. A base change or repair requires fresh observations for both.

The [StrictDoc requirement](../requirements/test-impact.sdoc) and its acceptance
metadata remain unchanged. Host trust and release decisions stay external.

## Open gaps

- `REQ-VIMP-001`, `REQ-VIMP-002`, `REQ-VIMP-003`, `REQ-VIMP-004`, `REQ-VIMP-006`, `REQ-VIMP-007`, `REQ-VIMP-008`, `REQ-VIMP-009`, `REQ-VIMP-012`: implemented in this checkout; only governance acceptance is open. No behavior gap is recorded in the [delivery record](test-impact-reconciliation.md).
- `REQ-VIMP-005`: a local pytest pilot passed on small synthetic projects in `src/` and flat layouts on 2026-12-11, and Vitest, Jest, Playwright, .NET, Rust Cargo and Godot/GdUnit adapters are implemented; the Tomefoundry/BookGenerator pilot and a large Python repository remain open.
- `REQ-VIMP-010`: the portable skill exists; adoption in a consumer repository is not observed.
- `REQ-VIMP-011`: no reporter. Status publication and signing are consumer policy, so define it at the authorized boundary or keep it deferred.
- `REQ-QA-003`: [Scanner outcomes](outcomes.md) distinguish completed findings from execution failure. Provider mapping and rollout remain external.
- `REQ-QA-008`: The [runner policy](outcomes.md) classifies normalized interruptions and errors. The [Node and pytest adapters](test-impact-adapters.md) reconcile summaries and exits for each chunk. [Node regressions](../test/impact/node-outcomes.test.js) cover failures and cancellations at exit zero, contradictory evidence and expected TODOs. [Vitest and Jest regressions](../test/impact/vitest-jest.test.js) cover failed assertions hidden by successful summaries, suite errors, interruptions and contradictory totals. [Playwright regressions](../test/impact/playwright.test.js) cover runner errors, nested verdicts, retries and missing or contradictory counts. [.NET regressions](../test/impact/dotnet.test.js) cover failed runs at exit zero, TRX counter mismatches and truncated reports. [Cargo regressions](../test/impact/cargo.test.js) cover multiple targets, exit-zero failures, missing summaries and display truncation. [Godot regressions](../test/impact/godot.test.js) cover exit-zero JUnit failures, nested totals and incomplete or ambiguous reports. [Command regressions](../test/impact/command-outcomes.test.js) cover separate streams, redaction, display truncation, empty output and capture overflow. Providers must supply truthful capture metadata.

## Limits of this record

- The other 19 quality and artifact UIDs stay with their recorded external owners; the ownership review is the record.
- The requirement files carry no `APPROVAL` or `STATUS` metadata, so a deterministic scan reports unresolved approval for every record.
- Open work is in the [backlog](backlog.md); backlog items are not requirement state.

# Reconciliation: incoming standalone expansion

Date: 2026-12-19. Scope: the incoming
[standalone-expansion proposal](archive/standalone-expansion/index.md). This
report records requirement-scope decisions. It grants no implementation,
command, release, publication or credential authority. Approved scope is not
acceptance, implementation or verification.

## Baseline and authority

- `node ../nidarium-documentation/skills/documentation-reconciliation/scripts/approval.mjs --root .`
  returned `{"scope":"incoming-requirements","mode":"dark","automaticActions":["deduplicate","clarify","extend","add","replace","retire","reject"]}`.
  The policy is the committed root [docs-governance.json](../docs-governance.json).
- Sources read: [test-impact.sdoc](../requirements/test-impact.sdoc),
  [quality.sdoc](../requirements/quality.sdoc),
  [requirement ownership](requirement-ownership.json),
  [UID ownership review](uid-ownership-review.md),
  [improvement requirement handoff](improvement-requirement-handoff.md),
  [requirement status](requirements-status.md),
  [requirements index](requirements-index.md), [backlog](backlog.md),
  [architecture](architecture.md), [capabilities](capabilities.md),
  [migration](migration.md), [README](../README.md), and all nine files of the
  incoming proposal.
- Baseline scan: `status.mjs scan` reported 14 unresolved records and no
  approved active records. `requirements/test-impact.sdoc` had 75 lines and
  `requirements/quality.sdoc` had 15 lines.
- Incoming inventory: one proposal with eight content files and 142 checklist
  items (architecture 27, affected testing 8, CLI and packaging 14, static
  analysis 28, evidence and regression 21, skill and precommit 15, rollout and
  release 29). The proposal also includes `triage.md` and prose outside the
  checkboxes; both are accounted for below.

## Findings

| # | Location | Problem | Observed / inferred | Resolution |
| --- | --- | --- | --- | --- |
| 1 | [archived triage](archive/standalone-expansion/triage.md) | Triage was checked at 0.14.0; current version is 0.35.0 | Observed: 0.31.0 to 0.35.0 added history, coverage map, Graphify edges and doctor local-state checks. The open-item list is unchanged | Keep triage as historical input; current state is in this report and requirement status |
| 2 | Proposal §15; [README](../README.md) | Proposal asks for early public release, npm publication and a license decision | Observed: package is private, no root `LICENSE`, and project rules keep publication and licensing with the owner | Conflict; public release stays owner-gated and is not approved here |
| 3 | Proposal §3 bullet 6; [test-impact-reconciliation](test-impact-reconciliation.md) | Proposal asks for baseline and current graphs for removed relationships | Observed: the baseline graph was removed on 2026-12-11; deleted and renamed files already expand to the owning component | Conflict resolved in favor of the simpler current behavior; no baseline graph requirement added |
| 4 | Proposal §3 bullet 4; §11 bullet 2 | Proposal asks for a staged scope that represents exactly the index | Observed: `--working-tree` includes staged files but does not isolate the index; no hook or staged snapshot exists | New requirement `REQ-VIMP-018` |
| 5 | Proposal §4; §6; §7 | No static provider contract, static providers or baseline-aware findings exist | Observed: `shared/scripts/impact/` has test adapters only; no `--checks`, `--profile`, static provider or baseline code | New requirements `REQ-VIMP-014`, `REQ-VIMP-015`, `REQ-VIMP-016` |
| 6 | Proposal §3 bullet 2 and changed ranges; §8 `--checks`/`--profile` | No provider-neutral impact representation, changed ranges or profile selection exist | Observed: current plan schema is test-oriented; CLI has modes but no check/profile selection | New requirements `REQ-VIMP-013`, `REQ-VIMP-017` |
| 7 | Proposal §9 examples; [examples](../examples/nidarium/README.md) | Proposal asks for Node, Python and mixed-language examples | Observed: only a Nidarium Node example exists | Tracked in the backlog; not a requirement |
| 8 | Proposal §12; §13 metrics; §14 | Trusted GitHub replacement, savings measurement, pilots and broader rollout are open | Observed: they are already tracked in the backlog; status publication and signing remain consumer policy | Duplicate; keep in backlog |

## Incoming proposals

| Incoming item and source | Current requirement ID or item locator | Relationship | Evidence and observed/inferred | Disposition and canonical destination |
| --- | --- | --- | --- | --- |
| §1 objective; §16 sequence and gates; §17 documentation | Existing boundaries; [backlog](backlog.md); [architecture](architecture.md) | duplicate / conflicts | Observed: Verify already owns the impact MVP and uses linked documentation. The proposal's stage plan duplicates backlog and status; public release conflicts with the owner gate | Keep as context. Reject the stage table as planning authority; keep public release owner-gated; documentation practice stays with current rules |
| §2 all 9 checklist items and suggested layout | [architecture](architecture.md); [migration](migration.md); `REQ-VIMP-012` | duplicate | Observed: engine lives in `shared/scripts/impact/`, has no Nidarium runtime dependency, keeps facades and uses the existing package layout | No requirement change. Do not force the illustrative `src/impact-analysis/` layout. Owner boundaries stay as written |
| §3 bullets 2, 4 (changed ranges), 5 | `REQ-VIMP-013` | new | Observed: no versioned provider-neutral impact representation and no changed ranges | Add `REQ-VIMP-013`; approved for planning, not implemented |
| §3 bullets 1, 3, 4 (scope split), 6 to 11 and closing paragraphs | `REQ-VIMP-001`, `REQ-VIMP-002`, `REQ-VIMP-003`, `REQ-VIMP-004`, `REQ-VIMP-008`, `REQ-VIMP-018` | duplicate / extends | Observed: scopes, rename/delete handling, mappings, invalidation, deterministic output and fallback rules exist. The exact-index staged scope is new in `REQ-VIMP-018`; bullet 6 baseline graph conflicts with the documented simplification | Keep existing behavior. No baseline graph requirement. Staged scope goes to `REQ-VIMP-018` |
| §4 bullets 1 to 5, 6 (trust constraint) and scope table | `REQ-VIMP-014`; `REQ-VIMP-005` | extends / new | Observed: command adapters exist; no provider metadata, planning-without-execution contract, scope-expansion record or static-provider interface | Add `REQ-VIMP-014`; keep test adapter behavior in `REQ-VIMP-005`; no automatic execution of commands from an unreviewed repository |
| §4 bullets 6 (command adapter) and 7 (future API/MCP) | `REQ-VIMP-005`, `REQ-VIMP-012` | duplicate | Observed: configured command adapter exists; no service or API/MCP is established or required | No new requirement. Keep API/MCP outside current scope |
| §5 all 8 checklist items and target paragraph | `REQ-VIMP-001` to `REQ-VIMP-009`, `REQ-VIMP-012`; [backlog](backlog.md) | duplicate | Observed: selection, adapters, outcomes, fixtures, fallbacks and synthetic corpus exist. Real pytest, large Python, Tomefoundry, alpha adoption and performance targets remain unmeasured | No requirement change. Pilots and measurements stay in the backlog; do not mark existing requirements verified |
| §6 bullets 1 to 11, including analysis versus reporting scope | `REQ-VIMP-013`, `REQ-VIMP-014`, `REQ-VIMP-015`; `REQ-VIMP-004` | new / extends | Observed: no static provider, finding normalization or static failure classification exists | Add `REQ-VIMP-015` with `REQ-VIMP-013`/`014`; approved for planning, not implemented |
| §6 "Later deterministic quality providers" checklist | `REQ-VIMP-005`, `REQ-VIMP-015`; [backlog](backlog.md) | extends | Observed: complexity and static providers are pending; existing adapters cover several listed languages. No duplication, dead-code, SAST, build or additional adapter requirement exists | Defer the later provider list; it is not a prerequisite and adds no requirement now |
| §7 bullets 1 to 10 | `REQ-VIMP-016` | new | Observed: no baseline, finding identity or classification code exists | Add `REQ-VIMP-016`; approved for planning, not implemented |
| §7 bullet 11 (preserve findings for work items) | Consumer work-item process | duplicate / reject | Inferred: storing and managing work items belongs to the consumer, not this verification tool | No Verify requirement; keep outside Verify scope |
| §8 bullets 1 to 4, profile table and example configuration | `REQ-VIMP-017`; `REQ-VIMP-001`, `REQ-VIMP-002`, `REQ-VIMP-004`, `REQ-VIMP-006`, `REQ-VIMP-007`, `REQ-VIMP-009` | duplicate / new | Observed: current CLI has plans, human/JSON output, exit codes, modes, versioned config and explicit scopes. No `--checks`, `--profile` or profile precedence exists | Add `REQ-VIMP-017` for composable checks and profiles; keep existing CLI/config behavior in current requirements |
| §9 bullets 1 to 4, 5, 6, 8 to 10 | `REQ-VIMP-012`; [getting-started](getting-started.md); [migration](migration.md) | duplicate | Observed: private tarball install, `init`, `doctor`, offline operation and rollback docs exist; upgrades are partly documented. Public npm publication is not approved | No new requirement. Publication and independent release stay owner-gated |
| §9 bullet 7 (examples) and bullet 8 (clean packed install) | [backlog](backlog.md) | new / extends | Observed: only the Nidarium Node example exists; no Python or mixed-language example or clean packed-install evidence is recorded | Add a backlog item for Python and mixed-language examples and a clean packed install outside Nidarium |
| §10 all 6 checklist items and canonical workflow | `REQ-VIMP-010`; [affected-verification skill](../skills/affected-verification/SKILL.md) | duplicate | Observed: the versioned skill exists and documents the edit/repair/delivery loop. Consumer adoption and static-profile documentation wait for those providers | No new requirement. Adoption and future distribution stay in the backlog or outside current scope |
| §11 bullets 1 to 5 | `REQ-VIMP-018` | new | Observed: no pre-commit hook, staged-content snapshot or read-only hook execution exists | Add `REQ-VIMP-018`; approved for planning, not implemented |
| §11 bullets 6 to 9 | `REQ-VIMP-006`, `REQ-VIMP-008`; [backlog](backlog.md) | duplicate | Observed: workspace reuse, evidence binding and stale-content rejection exist; hooks remain non-authoritative. Caching stays deferred | No new requirement |
| §12 all 10 checklist items | `REQ-VIMP-006`, `REQ-VIMP-007`, `REQ-VIMP-011`, `REQ-VIMP-014` to `REQ-VIMP-017`; [backlog](backlog.md) | duplicate / extends | Observed: evidence already records content/config digest, scope, selection reasons, timing and toolchain; published status, signing and GitHub replacement are absent and consumer-owned. New provider/static/profile fields arrive with the planned requirements | No wording change to existing records. Trusted replacement stays in the backlog; status publication remains consumer policy |
| §13 all 12 checklist items | `REQ-VIMP-001` to `REQ-VIMP-011`, `REQ-VIMP-013` to `REQ-VIMP-018`; [backlog](backlog.md) | duplicate / extends | Observed: the selection corpus exists. Static, baseline, profile and staged cases belong to the new requirements; savings, overhead, fallbacks and false-negative measurements stay in the backlog | No separate requirement. Test cases are part of the implementing requirements |
| §14 Pilot A, Pilot B and further rollout | [backlog](backlog.md); [test-impact-reconciliation](test-impact-reconciliation.md) | duplicate | Observed: Pilot 1 is recorded in Nidarium; Tomefoundry/BookGenerator and further projects are open. No repository access or pilot evidence exists here | No requirement change. Keep pilots in the backlog; do not claim completion |
| §15 all 8 checklist items; §9 release/publication items | [README](../README.md); [backlog](backlog.md); owner gate | conflicts | Observed: repository is private, has no root `LICENSE`, and project rules reserve public release and licensing to the owner | Reject as a Verify scope decision. Defer all publication steps to the owner; preserve the private state |
| §16 final handoff checklist | [backlog](backlog.md); [requirements-status](requirements-status.md) | duplicate | Observed: handoff quality is covered by the current docs, evidence and backlog. No delivered claim is made for unimplemented items | Keep as checklist context; no new requirement |
| §17 documentation and reporting bullets | [AGENTS](../AGENTS.md); [docs index](index.md); this report | duplicate | Observed: linked docs, requirement reconciliation and reporting practice are already in force | No requirement change; this report records the reconciliation |

## Canonical requirements

Added to [test-impact.sdoc](../requirements/test-impact.sdoc). Each new record
has `APPROVAL: approved` and `STATUS: planned`, which records the delegated scope
decision only. No evidence is attached and no requirement is verified or
accepted.

| UID | Title | Source item |
| --- | --- | --- |
| `REQ-VIMP-013` | Versioned shared impact representation | §3 versioned representation and changed ranges; §6 shared impact plan |
| `REQ-VIMP-014` | Replaceable verification provider contract | §4 provider interface, metadata, planning, scope expansion and trust |
| `REQ-VIMP-015` | Static verification providers | §6 static analysis providers and explicit failure outcomes |
| `REQ-VIMP-016` | Baseline-aware findings | §7 finding classification, baselines and agent constraints |
| `REQ-VIMP-017` | Composable checks and profiles | §8 check categories, profiles and precedence |
| `REQ-VIMP-018` | Staged-content validation and optional pre-commit hook | §3 staged scope; §11 staged snapshot and hook |

Existing `REQ-VIMP-001` to `REQ-VIMP-012`, copied `REQ-QA-003` and
`REQ-QA-008`, the 19 externally owned UIDs and pinned `REQ-CI-009` keep their
statements and status. The existing records carry no `APPROVAL` or `STATUS`
metadata, so the scan lists them as unresolved; this run did not change them.

## Delegated decisions

| Date | Approver and mode | Source item | Canonical requirement | Action and rationale |
| --- | --- | --- | --- | --- |
| 2026-12-19 | Nidarium documentation factory, dark mode | §3 bullets 2, 4, 5 | `REQ-VIMP-013` | Add and approve for planning. Two providers need one deterministic impact representation; changed ranges are not represented today. Not implemented |
| 2026-12-19 | Nidarium documentation factory, dark mode | §4 bullets 1 to 5, 6 | `REQ-VIMP-014` | Add and approve for planning. Test adapters exist, but no replaceable provider contract exists for static providers. Not implemented |
| 2026-12-19 | Nidarium documentation factory, dark mode | §6 bullets 1 to 11 | `REQ-VIMP-015` | Add and approve for planning. Static analysis is absent; define it without making it a prerequisite for the test MVP. Not implemented |
| 2026-12-19 | Nidarium documentation factory, dark mode | §7 bullets 1 to 10 | `REQ-VIMP-016` | Add and approve for planning. Baseline classification is absent; blocking policy stays with the project and agents cannot reset trusted baselines. Not implemented |
| 2026-12-19 | Nidarium documentation factory, dark mode | §8 bullets 1 to 4, profiles | `REQ-VIMP-017` | Add and approve for planning. Check and profile selection is absent; required delivery policy outranks a smaller request. Not implemented |
| 2026-12-19 | Nidarium documentation factory, dark mode | §3 bullet 4; §11 bullets 1 to 5 | `REQ-VIMP-018` | Add and approve for planning. Exact-index staged validation and an optional hook are absent; hooks stay non-authoritative. Not implemented |
| 2026-12-19 | Nidarium documentation factory, dark mode | §3 bullet 6 | Current behavior | Reject baseline graph reconstruction. Component expansion already covers deletes and renames; avoid restoring removed complexity |
| 2026-12-19 | Nidarium documentation factory, dark mode | §6 "Later deterministic quality providers" | Backlog | Defer the later provider list. Keep the current adapters and add no prerequisite requirements |
| 2026-12-19 | Nidarium documentation factory, dark mode | §7 bullet 11 | Consumer work items | Reject from Verify scope. Work-item storage belongs to the consumer |
| 2026-12-19 | Nidarium documentation factory, dark mode | §9 bullet 7 and packed-install check | Backlog | Add a backlog item for Python and mixed-language examples and a clean packed install outside Nidarium |
| 2026-12-19 | Nidarium documentation factory, dark mode | §15; §9 publication bullets | Owner gate | Reject public release and publication scope here. Licensing and release ownership need the owner; keep the repository private |
| 2026-12-19 | Nidarium documentation factory, dark mode | §1, §2, §5, §10, §12, §13, §14, §16, §17 | Existing records and backlog | Keep duplicates unchanged. No new requirement or wording change; pilots, trusted replacement and measurements stay in the backlog |

## Proposed lifecycle corrections (not applied)

- Existing `REQ-VIMP-001` to `REQ-VIMP-012` still lack `APPROVAL` and `STATUS`
  metadata. Their scope approval, acceptance and verification stay open.
- `REQ-QA-003` and `REQ-QA-008` are copied proposed statements and keep their
  exact wording and proposed state.
- The implementation of `REQ-VIMP-001` to `REQ-VIMP-009`, `REQ-VIMP-012` is
  recorded in the delivery record and requirement status; the six new records
  have no implementation or evidence.

## Unresolved questions

- Owner decision needed: open-source license, public release and package
  publication.
- Owner decision needed: approval or acceptance of the existing proposed
  `REQ-VIMP-001` to `REQ-VIMP-012` records beyond the recorded scope decisions.
- Pilot evidence remains open for Tomefoundry/BookGenerator, a large Python
  repository, Pilot 1 savings and selection latency, and trusted status
  replacement.

## Inventory reconciliation

Before: 1 incoming proposal, 8 content files, 142 checklist items and 1 triage
record; status scan 14 unresolved, 0 approved active.

After: 0 open incoming proposals; 1 proposal archived at
[docs/archive/standalone-expansion](archive/standalone-expansion/index.md); 6
new planned requirements with scope approved; all 142 checklist items and the
prose mapped in the table above to existing requirements, new requirements,
the backlog, consumer scope or the owner gate; no requirement implemented or
verified by this change.

Checks: `approval.mjs --root .` returned dark mode; `status.mjs scan` reports 6
planned, 14 unresolved, 0 verified and 0 accepted active requirements;
`check-requirement-handoff.js` preserves the 21 pinned ownership rows and copied
quality statements; affected document links were checked.

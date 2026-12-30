---
status: archived
visibility: private
---

> Archived 2026-12-19. Decisions and requirement mapping are in the
> [standalone-expansion reconciliation](../../standalone-expansion-reconciliation.md).
> The original triage text below is unchanged.

# Triage: standalone expansion against Verify as of 0.14.0

Checked 2026-12-11. This is the one place that maps the [proposal](index.md) to the records and code that already cover it. It approves nothing, ticks no checklist item and changes no requirement. **Observed** means the file named was read; **inferred** means reasoned from the code layout and is not recorded evidence. Implemented is not accepted: `REQ-VIMP-001` to `REQ-VIMP-012` stay proposed (see [requirement status](../../requirements-status.md)).

| Proposal section | Existing authority | State | Disposition |
| --- | --- | --- | --- |
| §1 Objective | [README](../../../README.md), [capabilities](../../capabilities.md) | Observed: the 0.13.0 MVP was continued, not restarted | Keep as context |
| §2 Ownership and architecture | [architecture](../../architecture.md), [extraction inventory](../../extraction-inventory.md), [migration](../../migration.md), `REQ-VIMP-012` | Observed: engine lives in `shared/scripts/impact/`; no Nidarium dependency; facades kept. The proposed `src/impact-analysis/...` layout was explicitly "adapt to the actual repository" and was not adopted | Covered; layout not needed |
| §3 Shared impact engine | [test-impact-analysis](../../test-impact-analysis.md), [reconciliation](../../test-impact-reconciliation.md), `REQ-VIMP-001`, `002`, `003` | Observed: three scopes, rename/delete, cycle-safe reverse traversal, conservative fallback, per-test reasons. Observed gap: no provider-neutral impact representation and no changed ranges | Mostly covered; remainder open |
| §4 Provider contract | `REQ-VIMP-005`, [adapters](../../test-impact-adapters.md) | Observed: test and command adapters only. No static-provider interface, no analysis-versus-reporting scope split | Open; belongs to the first static provider |
| §5 Affected testing MVP | `REQ-VIMP-001` to `009`, [reconciliation](../../test-impact-reconciliation.md) | Observed: implemented and tested on synthetic repositories. Real pytest, large Python repo, performance targets and Tomefoundry pilot unmeasured | Covered; evidence open, tracked in [backlog](../../backlog.md) |
| §6 Static analysis MVP | None | Observed: no static provider, no finding normalization | Not started; unowned. Needs a requirement decision before work |
| §7 Baseline-aware findings | None | Observed: absent (no baseline or finding code in `shared/scripts/impact/`) | Not started; depends on §6 |
| §8 CLI, profiles, configuration | [test-impact-analysis](../../test-impact-analysis.md), `REQ-VIMP-004`, `REQ-VIMP-009` | Observed: `init`, `doctor`, `plan`, `run`, `explain`, `verify-evidence`, `--mode affected\|smoke\|full`, `--format json`, versioned strict config. Absent: `--checks`, `--profile`, profile precedence rules | Commands covered; checks and profiles open (need §6) |
| §9 Installation and packaging | [getting-started](../../getting-started.md), `REQ-VIMP-012`, package.json | Observed: `bin` entry, tarball-installable private package, `init`/`doctor`. Package is `private`; no public release, no Python or mixed-language examples; license unresolved | Partly covered; release items belong to §15 and the owner |
| §10 Agent skill | [affected-verification](../../../skills/affected-verification/SKILL.md), `REQ-VIMP-010` | Observed: skill exists at 0.14.0. Adoption in a consumer repository not observed. The proposal's `selective-testing` name was wrong and is corrected in the text | Covered; generalizing to static checks waits for §6 |
| §11 Pre-commit and workspace reuse | `REQ-VIMP-008`, `REQ-VIMP-002` | Observed: workspace reuse, incremental snapshots, stale-content rejection, change detection during execution. Observed gap: working-tree scope includes staged files but does not run against an isolated index snapshot; no hook integration | Reuse covered; staged snapshot and hook open |
| §12 Evidence and trusted replacement | `REQ-VIMP-006`, `007`, `011`, [test-impact-evidence](../../test-impact-evidence.md) | Observed: content-bound evidence and distinct outcomes. Status publication and signing not implemented; replacement not demonstrated | Evidence covered; trusted replacement open ([backlog](../../backlog.md)); consumer owns policy |
| §13 Regression policy | `REQ-VIMP-009`, [reconciliation](../../test-impact-reconciliation.md), `test/` | Inferred for static, baseline and stale-status cases (no code); observed for the selection corpus | Selection corpus covered; static/baseline cases wait for §6/§7 |
| §14 Pilots | [backlog](../../backlog.md) | Pilot 1 recorded in Nidarium; Pilot 2 and others not started | Tracked in backlog; do not duplicate here |
| §15 Public release preparation | [README](../../../README.md), [backlog](../../backlog.md) | Observed: private, no root license, release ownership unresolved | Owner decision; nothing to implement |
| §16 Sequence and gates | [backlog](../../backlog.md) | Stages A to C largely observed as implemented, D to H not started | Superseded by backlog and requirement status |
| §17 Documentation and reporting | [AGENTS.md](../../../AGENTS.md), [documentation index](../../index.md) | Observed: done by the linked documentation structure | Covered |

## Consolidated open items

Not covered by any existing record, so they need a requirement or backlog decision from the governance owner before any work:

1. Static analysis providers, finding normalization and baseline comparison (§4, §6, §7).
2. `--checks` and `--profile` selection with policy precedence (§8).
3. Staged-index snapshot and optional pre-commit hook (§11).
4. Provider-neutral impact representation, changed ranges (§3).
5. Python and mixed-language examples (§9).

Everything else either duplicates an existing record or is already in the backlog. The proposal text is preserved unchanged apart from the skill name, so approvals and provenance stay traceable. Recommended governance step: accept §1 to §5 and §10 as reference for the existing `REQ-VIMP-*` set, and decide separately whether items 1 to 3 become new requirements. This document does not do either.

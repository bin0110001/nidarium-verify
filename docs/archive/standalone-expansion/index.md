---
status: archived
visibility: private
---

> Archived 2026-12-19. Decisions and requirement mapping are in the
> [standalone-expansion reconciliation](../../standalone-expansion-reconciliation.md).
> The original proposal text below is unchanged.

# Nidarium Verify — Standalone Distribution and Generalized Change-Aware Verification

**Status:** Supplemental implementation handoff  
**Priority:** P0 for the shared foundation, affected testing MVP and internal adoption; P1 for static analysis and quality gates  
**Date:** 2026-12-10

Triage against the current implementation and records: [triage.md](triage.md).

## 1. Objective and relationship to existing work

Continue the previously assigned deterministic affected-test MVP. The owner has already delivered that original implementation plan to the local agent, but has not yet delivered the independent distribution instructions or the static analysis expansion. This document combines those two supplemental directions into one actionable work plan.

Nidarium Verify should become an independently installable, extensible, deterministic verification toolkit for developers and coding agents. It should identify what changed, determine the appropriate validation scope, execute existing verification tools locally, and produce trustworthy evidence. Tests are the first consumer of a shared change impact engine; static analysis is the second.

Primary goals:

- Release useful standalone functionality publicly early, independently of the full Nidarium factory.
- Make installation and adoption across our other repositories straightforward.
- Stop running entire test suites after every minor edit when a defensible smaller scope exists.
- Run relevant static code analysis before changes are checked in, without duplicating impact analysis logic.
- Eventually replace routine GitHub-hosted test execution with trusted local or factory execution, while retaining appropriate merge gates and regression coverage.

**Do not restart the existing MVP.** Inspect current progress, preserve working code and tests, reconcile the new direction with existing requirements, and make the smallest architectural changes necessary. The original MVP requirements remain in force except where explicitly refined here. Do not mark any existing requirement fulfilled without evidence.

Product positioning: **Nidarium Verify — Verify what changed, not everything.** This is a design goal, not a guarantee that full validation is never needed.

## 2. Repository ownership and architecture (P0)

Moved to [Architecture and impact engine](architecture-and-impact.md).

## 3. Shared change impact engine (P0)

Moved to [Architecture and impact engine](architecture-and-impact.md).

## 4. Verification provider contract (P0 foundation, P1 expansion)

Moved to [Architecture and impact engine](architecture-and-impact.md).

## 5. Complete and adopt affected testing MVP (P0)

Moved to [Affected testing MVP](affected-testing.md).

## 6. Static analysis MVP (P1)

Moved to [Static analysis and baselines](static-analysis.md).

## 7. Baseline-aware quality findings (P1)

Moved to [Static analysis and baselines](static-analysis.md).

## 8. CLI, profiles and configuration

Moved to [CLI, configuration and packaging](cli-and-packaging.md).

## 9. Installation, packaging and onboarding (P0)

Moved to [CLI, configuration and packaging](cli-and-packaging.md).

## 10. Canonical agent skill and portable adoption (P0/P1)

Moved to [Agent skill and pre-commit](skill-and-precommit.md).

## 11. Pre-commit and workspace reuse (P1)

Moved to [Agent skill and pre-commit](skill-and-precommit.md).

## 12. Unified evidence and trusted GitHub replacement

Moved to [Evidence and regression policy](evidence-and-regression.md).

## 13. Regression policy and quality assurance

Moved to [Evidence and regression policy](evidence-and-regression.md).

## 14. Pilot rollout

Moved to [Rollout, release and reporting](rollout-and-release.md).

## 15. Early public release preparation (parallel, not an MVP blocker)

Moved to [Rollout, release and reporting](rollout-and-release.md).

## 16. Execution sequence and acceptance gates

Moved to [Rollout, release and reporting](rollout-and-release.md).

## 17. Documentation and reporting

Moved to [Rollout, release and reporting](rollout-and-release.md).

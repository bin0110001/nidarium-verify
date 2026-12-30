<!-- Part of [Standalone expansion](index.md): Rollout, release and reporting. Original text, unchanged. -->

## 14. Pilot rollout

### Pilot A — Nidarium
- [ ] Establish current full-suite baseline and representative isolated/shared-component changes.
- [ ] Integrate the pinned Verify package through existing facades where necessary.
- [ ] Validate Node test selection and existing fixture lifecycle.
- [ ] Integrate the agent skill; stop unconditional full-suite runs where policy permits.
- [ ] Add existing static tooling as P1 providers and compare against full analysis.

### Pilot B — Tomefoundry / BookGenerator
- [ ] Configure Python/pytest and explicit browser/cross-layer test groups.
- [ ] Map templates, static assets, database changes and shared fixtures conservatively.
- [ ] Install the same standalone package and skill without Nidarium runtime dependency.
- [ ] Measure test and static analysis savings, recording known gaps.

### Further rollout
- [ ] Extend to TableFlux, animation pipeline and other projects as supported adapters become available.
- [ ] Document unsupported languages/frameworks and safe full-suite fallback.
- [ ] Demonstrate trusted GitHub check replacement for a pilot before broader migration.

## 15. Early public release preparation (parallel, not an MVP blocker)

The existing Verify README previously described a private, unpublished extraction prototype without a resolved root license. Recheck current state rather than assume that remains unchanged.

- [ ] Prepare a standalone README aimed at developers and coding agents, with a quick start and realistic affected-verification examples.
- [ ] Document supported languages/tools, configuration, fallback rules, limitations, security model, contribution instructions and release notes.
- [ ] Review repository contents and history for private data, credentials, proprietary code and internal-only references; resolve findings before public visibility changes.
- [ ] Review extracted-code provenance, third-party licenses and dependency compatibility.
- [ ] Obtain explicit owner approval for the open-source license and public release. Do not make the repository public or publish packages before approval.
- [ ] Remove private-only package dependencies where needed and test public-compatible installation from a clean environment.
- [ ] Prepare versioned GitHub release artifacts and npm publication instructions; use an alpha/pre-release label until appropriate.
- [ ] Make clear which functionality is implemented, experimental or planned. Do not advertise static providers or GitHub replacement before they are demonstrated.

Existing private package versions may already exist. Continue from actual semantic version history; do not reset versions to 0.1.0 merely to follow an illustrative public roadmap.

## 16. Execution sequence and acceptance gates

| Stage | Priority | Deliverable / exit condition |
|---|---|---|
| A | P0 | Reconcile current work, ownership and shared impact/provider boundary without restarting the MVP |
| B | P0 | Working affected-test CLI, conservative fallback, explainable plans and independent installable package |
| C | P0 | Portable agent skill, configuration/onboarding, successful adoption in two pilot repositories |
| D | P1 | Basic static providers, shared plans, profiles and normalized findings |
| E | P1 | Baseline-aware gates, staged pre-commit workflow and workspace evidence integrity |
| F | P0 original delivery requirement / parallel | Trusted GitHub check replacement demonstrated for one pilot; owner-approved migration before retiring old checks |
| G | Parallel | Public alpha preparation and explicit owner approval; publish independently when ready |
| H | P2 | Additional language/quality providers, optional skills catalog, API/MCP and analytics |

Stages B and C are the first usable internal release. Do not wait for D–H to start using affected testing. The original broader MVP completion gate for trusted GitHub replacement remains in force, but is not a prerequisite for installing the alpha or using it locally.

### Final handoff checklist

- [ ] Current implementation reconciled; no duplicated impact engine or lost requirements.
- [ ] Verify installs and runs independently of Nidarium with pinned versions.
- [ ] Tests and static providers consume the same deterministic impact representation.
- [ ] Tests run locally with conservative fallback; first static providers run before commit.
- [ ] Actual execution scope and report scope are explicit and safe.
- [ ] Evidence is structured, snapshot-bound and rejects incomplete or stale results.
- [ ] Agent skill and pilot configurations are usable; measured results and limitations documented.
- [ ] Trusted GitHub replacement demonstrated before old gates are retired.
- [ ] Release preparation complete, with license/publication approval tracked separately.

## 17. Documentation and reporting

Follow the project’s linked, hierarchical documentation direction. Keep the main status page succinct; link to individual design, configuration, adapter, benchmark and evidence documents. Reconcile incoming requirements into canonical requirements, preserve IDs and approval history, and track deferred items explicitly.

At the end of each stage report changed repositories and files, completed checklist items, tests and evidence, measured savings, unresolved gaps, decisions requiring owner approval and next work. Keep detailed logs in linked evidence files instead of appending them to the main status page.

**Scope guard:** Do not delay the first usable affected-test release for a dedicated website, branding, public registry integration, full UI, a new hosted service, MCP, LLM-based analysis, universal language support, advanced dashboards or the broader workspace optimization subsystem. Use existing tooling and deliver incremental working releases.

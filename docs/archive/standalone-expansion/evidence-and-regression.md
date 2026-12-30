<!-- Part of [Standalone expansion](index.md): Evidence and regression policy. Original text, unchanged. -->

## 12. Unified evidence and trusted GitHub replacement

- [ ] Record provider/version, profile, policy/config digest, base/target or workspace digest, selected checks, actual execution scope, selection/fallback reasons, toolchain identity, results, normalized findings, elapsed time and appropriate output references.
- [ ] Distinguish passed, failed, skipped by policy, not applicable, unsupported, incomplete and indeterminate. Required checks in incomplete/unsupported/indeterminate states cannot silently pass.
- [ ] Validate runner completion and expected output; a zero exit alone is insufficient when the runner's result contract requires additional evidence.
- [ ] Handle logs and artifacts safely; avoid exposing secrets in reports or public status summaries.
- [ ] Inventory existing GitHub Actions test workflows and establish equivalent local/factory test and fixture execution.
- [ ] Report required check status from an authorized verifier or trusted factory boundary to the exact tested commit; protect status credentials and policy from modifying agents.
- [ ] Prevent agents that modify code from independently asserting authoritative passing checks or using stale evidence.
- [ ] Demonstrate replacement parity on at least one pilot; retain branch protection and required merge checks throughout migration.
- [ ] Do not disable existing required GitHub workflows until trusted replacement is verified and the owner approves migration.
- [ ] Preserve unrelated deployment, release, publishing and security workflows.

GitHub can remain the repository host and status display without executing the test suite itself. Do not equate a local hook or agent-generated JSON file with a trusted required check.

## 13. Regression policy and quality assurance

Default proposed cadence (configurable per project): affected checks after edits and repairs; delivery-scope validation before completion; check evidence freshness at push/merge; nightly full regression; full required validation before stable releases; conservative expansion for unknown impact, shared infrastructure, dependencies or validation-policy changes.

- [ ] Preserve and extend the original MVP regression corpus for change detection and test selection.
- [ ] Test provider scope expansion, explicit asset mappings, shared fixtures and dynamic/unresolved dependencies.
- [ ] Test static-only, test-only, combined and full profiles; verify shared impact analysis is consistent.
- [ ] Test changed-file lint and syntax failures, project-context type failures, duplication against unchanged code and configuration changes.
- [ ] Test finding identity after line shifts/renames, new/worsened/unchanged/resolved classifications and incomplete or incompatible baseline comparisons.
- [ ] Test staged content with conflicting unstaged edits, and workspace changes during verification.
- [ ] Test missing tools, malformed config, unexpected empty selection, incomplete runner output, timeout and nonzero exit.
- [ ] Test stale evidence rejection, exact commit binding and inability of untrusted callers to publish authoritative passing status.
- [ ] Test reproducibility of plan outputs, clean package installation and independent operation without Nidarium.
- [ ] Compare affected outcomes to full regression outcomes on representative changes; record every missed affected failure as a regression defect and investigate before trusted rollout.
- [ ] Track selection overhead, total/selected test counts, elapsed time, savings, fallback rate, false negatives and static analysis scope/reporting accuracy.

Do not silently accept a known failing regression baseline or claim proof of zero future false negatives from a limited benchmark.

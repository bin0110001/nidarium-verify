# Verify agent instructions

Read README.md, docs/capabilities.md, docs/architecture.md, docs/migration.md, docs/backlog.md and the requirement ownership records before editing. For documentation work, follow the external [documentation skills](docs/documentation-skills.md) in `../nidarium-documentation/skills`; do not copy or edit them here. The current scoped task is docs/agent-next-task.md. Inspect code and Git state first; preserve other work.

Verify is a private Node library. Keep release policy, evidence registration, orchestration and destination credentials with the consumer. Do not publish, create remotes, touch live databases or alter requirement wording or acceptance. Keep logs and command output protected; tests use disposable fixtures. Document missing prerequisites and do not report skips as passes.

Batch related work. Run npm test once when the destination bundle is ready; for edited behavior run the relevant node --test files. For a source handoff set NIDARIUM_SOURCE_DIR to a checkout with the pinned Git objects and run the commands in docs/getting-started.md. The Nidarium integration owner controls package mirrors and root lockfiles; do not push a default branch without the required authorization.

Navigation: [docs/index.md](docs/index.md). Documentation upkeep uses `documentation-maintenance`, `documentation-reconciliation` and `readme-maintenance` per [docs/documentation-skills.md](docs/documentation-skills.md).

Source control: branches, commit messages and landing on `main` follow `scm-policy.json`, enforced by `../nidarium-scm` (`node ../nidarium-scm/bin/scm.js start|check|merge`). Start tasks with `scm start <key>`; it uses the scheduler when configured and a local worktree otherwise. Run `scm hooks install` once per clone to enable the committed `.githooks` shims. Policy requirements are proposed in `../nidarium-scm/requirements/scm.sdoc`.

## Incoming requirement decisions

For an owner-authorized reconciliation, use the Nidarium documentation suite's documentation-reconciliation skill. Run its read-only `scripts/approval.mjs --root <checkout>` against this checkout and follow the root `docs-governance.json`. Use manual review if the policy is absent or invalid. Record decisions and rationale under the project's existing rules. This setting covers incoming requirements only. Preserve stricter acceptance rules, pinned upstream records, execution permissions and owner review gates.

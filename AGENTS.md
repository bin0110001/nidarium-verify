# Verify agent instructions

Read README.md, docs/capabilities.md, docs/architecture.md, docs/migration.md, docs/backlog.md and the requirement ownership records before editing. For documentation work, follow the external [documentation skills](docs/documentation-skills.md) in `../nidarium-documentation/skills`; do not copy or edit them here. At the start of each task read docs/m1-queue.md and take the first eligible open item in priority order. Preserve docs/backlog.md and the tool-discovery scope in docs/agent-next-task.md. Inspect code and Git state first; preserve other work.

Verify is a private Node library. Keep release policy, evidence registration, orchestration and destination credentials with the consumer. Do not publish, create remotes, touch live databases or alter requirement wording or acceptance. Keep logs and command output protected; tests use disposable fixtures. Document missing prerequisites and do not report skips as passes.

Batch related work. Run `node scripts/work-agent.js check` when the change is ready; for edited behavior run the relevant node --test files. For a source handoff set NIDARIUM_SOURCE_DIR to a checkout with the pinned Git objects and run the commands in docs/getting-started.md. The Nidarium integration owner controls package mirrors and root lockfiles; do not push a default branch without the required authorization.

Navigation: [docs/index.md](docs/index.md). Documentation upkeep uses `documentation-maintenance`, `documentation-reconciliation` and `readme-maintenance` per [docs/documentation-skills.md](docs/documentation-skills.md).

Work starts from `dev` and is merged into `dev`. Never start from or merge into `main`: the owner moves releases there. Claim a task before editing with `node scripts/work-agent.js start`, or register a new one first with `add-task --key <KEY> --title "<summary>" --owned "<paths>"`. Work only in the checkout that it prints, commit often, and finish with `node scripts/work-agent.js done "<summary>"`. It runs the tests that the change affects, pushes and opens the pull request, which then merges by itself when those tests pass. Never add or wait for an approval before `dev`. `npm test` runs on a release branch, not for each change. See the [landing guide](../Nidarium/docs/guides/landing.md).

Source control: branch names and commit messages follow `scm-policy.json`, enforced by the sibling `nidarium-scm` checkout. Run `scm hooks install` once per clone to enable the committed `.githooks` shims. Policy requirements are proposed in `../nidarium-scm/requirements/scm.sdoc`.

## Incoming requirement decisions

For an owner-authorized reconciliation, use the Nidarium documentation suite's documentation-reconciliation skill. Run its read-only `scripts/approval.mjs --root <checkout>` against this checkout and follow the root `docs-governance.json`. Use manual review if the policy is absent or invalid. Record decisions and rationale under the project's existing rules. This setting covers incoming requirements only. Preserve stricter acceptance rules, pinned upstream records, execution permissions and owner review gates.

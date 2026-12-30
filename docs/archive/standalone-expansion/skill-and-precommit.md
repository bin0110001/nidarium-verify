<!-- Part of [Standalone expansion](index.md): Agent skill and pre-commit. Original text, unchanged. -->

## 10. Canonical agent skill and portable adoption (P0/P1)

- [ ] Maintain the canonical Verify skill in `nidarium-verify`, versioned alongside its CLI. Expand the existing affected-verification skill into generalized verification as static providers become available.
- [ ] Document installation, configuration, profile choice, edit/repair loop, delivery validation, fallback behavior and evidence handling.
- [ ] Provide instructions for adding the skill to common coding agents using supported skill locations and a project-level `AGENTS.md` reference or equivalent.
- [ ] Keep the skill small; executable logic belongs in Verify, not in natural-language instructions.
- [ ] Support optional versioned skill distribution via future `nidarium-skills` and Scryquill; avoid independently maintained copies.
- [ ] Provide an adoption example including pinned utility version, project verification config and agent instructions.

Canonical agent workflow:

1. Make the requested change.
2. Determine the appropriate profile and comparison scope.
3. Run deterministic affected verification using the CLI.
4. Address failed tests and new/worsened findings relevant to the work.
5. Recalculate impact after repairs and rerun applicable checks.
6. Perform delivery-scope validation before task completion.
7. Preserve evidence; do not run the full suite reflexively unless policy or fallback requires it.

Agents must not skip selected tests, weaken mappings or policy, disable rules, alter trusted baselines or claim passing verification from incomplete results. Do not fix unrelated debt unless assigned.

## 11. Pre-commit and workspace reuse (P1)

- [ ] Provide optional Git pre-commit integration, plus a direct CLI invocation independent of hooks.
- [ ] Analyze and execute against actual staged content using a safe snapshot or equivalent isolation so unstaged changes cannot mask failures.
- [ ] Keep normal verification read-only with respect to tracked source; formatting fixes require explicit separate invocation.
- [ ] Provide actionable failures and make hook execution practical for routine development.
- [ ] Treat hooks as developer feedback, not authoritative merge checks; hooks can be bypassed.
- [ ] Support repeated runs in reused workspaces without requiring a new checkout for each edit.
- [ ] Bind plans and evidence to source snapshot and relevant environment/toolchain inputs; detect changes before/during execution and invalidate stale evidence.
- [ ] Preserve fixture isolation and cleanup; do not reuse evidence across different snapshots or workspaces without equivalence proof.
- [ ] Allow safe graph caching; defer test-result caching and broader workspace optimization until separately justified.

<!-- Part of [Standalone expansion](index.md): Static analysis and baselines. Original text, unchanged. -->

## 6. Static analysis MVP (P1)

Use existing deterministic tools rather than implementing new analyzers. Start with tools already configured in pilot projects; tool names below are examples, not mandatory dependencies.

- [ ] Syntax validation for applicable changed files.
- [ ] Formatting checks in read-only mode (e.g., existing Prettier or Ruff formatter configuration).
- [ ] Linting using existing project configuration (e.g., ESLint or Ruff).
- [ ] Static type checking (e.g., TypeScript or configured Python type checker), retaining required project context.
- [ ] File/function complexity checks using an appropriate configured tool.
- [ ] Generic command-based static analysis providers for existing scripts and other languages.
- [ ] Normalize findings with rule ID, provider, severity, path, range, message and fingerprint where supported.
- [ ] Select changed-file or affected-component execution appropriately.
- [ ] Report missing tools, unsupported scope, parser failures and incomplete scans explicitly; never treat them as successful mandatory checks.
- [ ] Run static analysis before commit as well as during edit/repair and delivery profiles.
- [ ] Ensure tests and static analysis reuse one impact plan for the same verified snapshot; recompute when inputs change.

### Later deterministic quality providers (P2)

- [ ] Cyclomatic and cognitive complexity.
- [ ] Duplicate code and functionality indicators, including comparisons against unchanged files.
- [ ] Maintainability metrics and dead code detection.
- [ ] Architectural boundary and dependency rules.
- [ ] Static application security analysis and dependency vulnerability scanning.
- [ ] Documentation/link and requirements traceability checks.
- [ ] Affected build validation.
- [ ] Additional language/test adapters: Rust, .NET, Godot/GDScript/GdUnit, Vitest/Jest, Playwright, optional Graphify provider and runtime coverage mapping.

Reconcile these with existing Nidarium quality requirements and provider ownership. Do not make all analyzers or languages prerequisites for the testing MVP.

## 7. Baseline-aware quality findings (P1)

Agents should not inherit an entire repository's historical technical debt when they make an isolated change.

- [ ] Define normalized findings with provider/rule identity, severity, path/range, message, evidence, fingerprint, tool/config version and baseline identity.
- [ ] Classify findings as new, worsened, unchanged, resolved or indeterminate against a trusted comparable baseline.
- [ ] Account for shifted line numbers and renamed files; do not use line numbers alone as stable identity.
- [ ] Allow project policy to block new/worsened findings while tracking unchanged debt separately. Existing critical findings may still block under explicit policy.
- [ ] Only classify findings as resolved when the relevant scope was actually analyzed; an excluded finding is not evidence of resolution.
- [ ] Invalidate or reconcile baselines after analyzer version, ruleset or configuration changes.
- [ ] Report missing or incompatible baselines as indeterminate; require configured fallback or explicit authorized acceptance.
- [ ] Prevent modifying agents from resetting trusted baselines, suppressing rules or weakening gates to achieve a passing result.
- [ ] Preserve existing findings separately for future continuous improvement work items.

Baseline comparison must not mask tool errors or newly introduced failures outside the changed lines when they result from the change.

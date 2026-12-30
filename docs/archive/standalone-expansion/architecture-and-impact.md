<!-- Part of [Standalone expansion](index.md): Architecture and impact engine. Original text, unchanged. -->

## 2. Repository ownership and architecture (P0)

- [ ] Inspect the current implementations in `bin0110001/nidarium-verify` and `bin0110001/Nidarium`, including package contracts, local verification scripts, extraction records, requirements, work items and current in-progress selective testing changes.
- [ ] Confirm the existing Verify repository is the canonical home of reusable impact analysis, verification planning, execution, result normalization and evidence generation.
- [ ] Move newly implemented reusable functionality from the main Nidarium repository into Verify if necessary. Preserve behavior, tests, requirement identifiers, attribution and migration history. Do not discard in-flight work.
- [ ] Reuse existing Verify command execution, TAP parsing, Git scanning where appropriate, fixture lifecycle and tool discovery rather than rebuilding them. Existing Git secret scanning is not itself a change detector.
- [ ] Keep factory orchestration, authorization, project governance, approval and release policy in Nidarium or its designated providers. Verify evaluates supplied validation policy; it does not grant release authorization.
- [ ] Ensure Verify does not depend on the main Nidarium repository, running Nidarium services, a persistent database, an LLM, or a network connection for normal local execution after installation (subject to configured tools and fixtures).
- [ ] Preserve compatibility facades and existing package consumers during migration; test both independent installation and Nidarium integration.
- [ ] Use the existing implementation language and package structure unless a documented technical constraint warrants a change.
- [ ] Document component ownership and avoid competing engines or duplicate requirements.

Suggested logical layout (adapt to the actual repository rather than force a directory migration):

```text
nidarium-verify/
  src/
    impact-analysis/
    dependency-graph/
    providers/
      tests/
      static/
    execution/
    evidence/
    cli/
  schemas/
  skills/affected-verification/SKILL.md
  examples/
  tests/
  README.md
  LICENSE                  # after owner approval
```

```text
Git / workspace snapshot
        |
Shared deterministic change impact engine
        |
Verification planner + project profile
        |
  +-----+----------------+-------------------+
  |                      |                   |
Affected tests      Static analysis     Future providers
  |                      |                   |
  +----------------------+-------------------+
        |
Execution, normalized results, content-bound evidence
        |
CLI / local agents / Nidarium / trusted GitHub check integration
```

A future `nidarium-skills` repository may provide a curated collection of portable skills. Product-specific skills remain canonical in their product repositories. The skills collection and Scryquill may distribute versioned references or generated copies of the Verify skill; neither is required for the MVP. Do not create another repository solely for the testing engine.

## 3. Shared change impact engine (P0)

- [ ] Separate Git change detection, dependency graph construction, impact analysis, provider planning and execution into reusable boundaries.
- [ ] Introduce a versioned impact representation independent of tests or any particular analyzer.
- [ ] Support staged, unstaged and untracked relevant files; commit comparisons and merge-base comparisons; additions, modifications, deletions and renames.
- [ ] Keep incremental, staged and delivery scopes distinct. Incremental scope compares against a validated workspace snapshot; staged scope represents exactly the index; delivery scope covers all proposed changes relative to the intended target baseline.
- [ ] Represent normalized changed paths, old/new paths, optional changed ranges, affected dependencies, affected components, unresolved edges, graph provenance, uncertainty and fallback reasons.
- [ ] Traverse reverse dependencies transitively with cycle handling; use baseline and current graphs where necessary to handle removed relationships, renames and deletions.
- [ ] Support explicit project mappings for non-code assets, schemas, templates, migrations, generated sources, fixtures and other dependencies not reliably inferred from imports.
- [ ] Invalidate stale graph data when relevant source, configuration, toolchain or dependency inputs change.
- [ ] Handle multiple components, missing history, unsupported languages, dynamic imports and ambiguous mappings conservatively.
- [ ] Produce stable, explainable decisions for equivalent inputs; sort outputs consistently. Runtime and timestamps may vary and should not be part of the deterministic plan digest.
- [ ] Preserve the original affected-test selection requirements: changed tests, explicit mappings, direct and transitive consumers, supplemental naming conventions, smoke tests and conservative expansion when coverage is uncertain.

The impact engine describes changes and relationships; each provider determines its minimum safe execution scope. A small diff is not evidence of small impact. Naming conventions alone cannot justify excluding otherwise potentially affected tests.

## 4. Verification provider contract (P0 foundation, P1 expansion)

- [ ] Define a small versioned interface that allows the initial test provider and future static providers to consume the same impact representation.
- [ ] Declare provider ID/version, category, supported languages/files, tool prerequisites, configuration schema, minimum safe scope, incremental capabilities, fallback behavior, timeout, result parser and baseline support.
- [ ] Support deterministic planning without running verification commands.
- [ ] Allow providers to expand scope when their tools need broader context; record requested and actual scope and reasons for expansion.
- [ ] Normalize execution outcomes and findings without requiring every tool to emit the same native format.
- [ ] Provide generic command-based adapters with explicit argument handling, working directory, environment, expected output and exit semantics. Treat configuration and tool execution as trusted project inputs; do not automatically execute commands from unreviewed repositories.
- [ ] Keep provider integration replaceable and suitable for future API/MCP exposure without implementing a service now.

| Scope | Typical use |
|---|---|
| Changed lines | Local formatting or whitespace rules where sound |
| Changed files | Syntax, linting, file complexity |
| Affected dependencies | Tests, type checks, contract consumers |
| Affected components | Integration tests, build targets, architecture checks |
| Full repository | Global analysis, duplication context, uncertain impact, full regression |

Separate **analysis scope** from **finding/reporting scope**. For example, duplication detection may need the entire repository to identify a new duplicate in a changed file. Type checking may need the entire configured project. Never filter tool inputs in a way that makes results unsound merely to reduce runtime.

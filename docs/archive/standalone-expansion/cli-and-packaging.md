<!-- Part of [Standalone expansion](index.md): CLI, configuration and packaging. Original text, unchanged. -->

## 8. CLI, profiles and configuration

### CLI (P0 core, P1 profile expansion)

Suggested commands; reconcile with existing CLI conventions and preserve compatibility:

```sh
nidarium-verify init
nidarium-verify doctor
nidarium-verify plan --working-tree
nidarium-verify run --working-tree
nidarium-verify run --base origin/main
nidarium-verify run --checks tests
nidarium-verify run --checks static
nidarium-verify run --checks tests,static
nidarium-verify run --profile pre-commit
nidarium-verify run --mode full
nidarium-verify explain --file webapp/db.py
nidarium-verify run --format json
```

- [ ] Support dry-run plans, human-readable output, JSON, meaningful exit codes, selection/fallback explanations, full override and time/count reporting.
- [ ] Define default comparison scope explicitly and never silently substitute incremental evidence for delivery validation.
- [ ] Version project configuration, impact plan and evidence schemas; validate malformed configuration and unknown required providers.
- [ ] Make check categories and profiles composable, with clear precedence and mandatory policy constraints. An agent's request for a smaller scope must not override required delivery policy.

### Suggested profiles

| Profile | Default scope and checks |
|---|---|
| Edit/repair | Fast affected tests, syntax, formatting, lint; optional type/complexity checks |
| Pre-commit | Staged-content affected tests, formatting, lint, configured type/complexity/duplication checks |
| Delivery | All proposed changes against target baseline; affected tests, relevant integration, required static/security/build gates |
| Full regression | Complete configured test and analysis suites with no incremental exclusions |

Example configuration shape, illustrative only:

```yaml
version: 1
selection:
  unknown_impact: component_or_full
  granularity: test_file
components:
  - id: backend
    source: [webapp/**]
    tests: [tests/test_*.py]
    adapter: pytest
  - id: browser
    source: [webapp/static/**, webapp/templates/**]
    tests: [tests/*-ui-test.js]
    adapter: node-script
mappings:
  - changed: [webapp/db.py]
    include: [tests/test_database*.py, tests/test_migrations*.py]
full_suite_triggers: [pyproject.toml, requirements*.txt, package-lock.json]
# Provider/profile configuration to follow the actual versioned schema.
```

The initializer must not silently activate unsafe exclusions or run commands discovered in a repository. Generated configuration should be reviewable and conservative.

## 9. Installation, packaging and onboarding (P0)

- [ ] Establish independent versioned releases using the existing Node.js package conventions.
- [ ] Provide an installable npm package and standalone CLI with appropriate package metadata, executable entry point and lockfile discipline.
- [ ] Allow private/local tarball installation before public package publication; avoid requiring a checkout of the parent factory.
- [ ] Support pinned package versions and reproducible consuming-project installations. Use semantic versioning and document schema/skill compatibility.
- [ ] Provide deterministic `init` detection of common repository structures, languages, frameworks and existing test commands; generate a conservative configuration and surface unresolved mappings.
- [ ] Provide `doctor` or equivalent diagnostics for tool availability, configuration, repository history and supported adapters.
- [ ] Provide examples for Node.js, Python and mixed-language repositories.
- [ ] Verify installation from a packed artifact in a clean checkout outside Nidarium and from a Python project with the documented Node runtime prerequisite.
- [ ] Ensure normal verification is offline-capable once dependencies and fixtures are provisioned; document exceptions.
- [ ] Document upgrades, configuration migration and rollback to a previous pinned version.

Proposed package name and invocation (verify namespace ownership and actual release metadata first):

```sh
npm install --save-dev --save-exact @nidarium/verify@<released-version>
npx nidarium-verify init
npx nidarium-verify run
```

For non-Node projects, document an isolated installation or pinned package invocation that does not require converting the application into a Node project. Do not promise standalone native binaries until they exist.

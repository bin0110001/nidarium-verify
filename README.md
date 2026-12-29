# Nidarium Verify

Private, unpublished local extraction prototype for concrete verification utilities from Nidarium. This is a library slice, not a standalone verification service or release gate.

## Test impact analysis (0.75.0)

The package now includes a standalone deterministic impact engine and the `nidarium-verify` CLI. It detects Git changes, selects affected tests from dependency and explicit evidence, runs Node test, pytest, Vitest, Jest, Playwright, .NET, Rust Cargo, Godot/GdUnit or configured command groups locally, and writes content-bound evidence. Adapters record failed test names where the tool prints them, so a failed full-suite test can become a regression case with a review date. It needs no LLM, external service or database. Staged runs and `pre-commit` write `.nidarium-verify/evidence-staged.json` by default, so they do not replace delivery evidence in `.nidarium-verify/evidence.json`. Staged Godot runs import the disposable snapshot before GdUnit4, so projects that ignore `.godot/` work without staging a generated class cache. Staged evidence records each executed component's resolved tool identity (`name`, `version`, `source`); tools and installed dependencies outside the Git index still come from the host or worktree. Provider declarations state each adapter's staged support and its inputs from the staged snapshot or the host, using a closed token list; staged planning and runs ignore worktree local selection state, projects can declare expected tool versions in `tool_versions` for standard tools, per-component `component:<id>` tools and `static:<id>` checks, with optional `version_command` probes; `doctor` and runs check them, `doctor` warns when resolved tools or the Python toolchain differ from recorded evidence, `verify-evidence --strict-tools` rejects any evidence on tool or Python toolchain drift, and `plan --staged` and `doctor` report selected adapters without staged support. Configured static baselines also require the recorded per-check `tools` identity; a missing or different tool identity makes findings indeterminate. Real-tool staged tests run Vitest, Jest, Playwright, pytest, .NET, Cargo and Godot when the tools are installed, and skip with a reason when they are missing. `npm run test:real-tools` installs pinned tools and runs them; see [real-tool test setup](docs/test-impact-adapters.md#real-tool-test-setup-0660).

```sh
nidarium-verify init
nidarium-verify doctor
nidarium-verify plan --working-tree
nidarium-verify plan --staged
nidarium-verify run --staged
nidarium-verify pre-commit
nidarium-verify hook status
nidarium-verify run --working-tree
nidarium-verify run --base origin/main
nidarium-verify explain --file webapp/db.py
nidarium-verify syntax --working-tree
nidarium-verify syntax --staged
nidarium-verify static --staged
nidarium-verify static --working-tree
nidarium-verify static --plan --working-tree
nidarium-verify syntax --baseline baseline.json --working-tree
nidarium-verify static --baseline baseline.json --working-tree
nidarium-verify providers --format json
nidarium-verify regression add --test tests/price.test.js --evidence .nidarium-verify/evidence.json
nidarium-verify regression confirm --test tests/price.test.js --days 90
```

Read the [analysis guide](docs/test-impact-analysis.md), [adapters](docs/test-impact-adapters.md), [evidence](docs/test-impact-evidence.md), [CI migration](docs/test-impact-ci-migration.md), [reconciliation](docs/test-impact-reconciliation.md), the [agent skill](skills/affected-verification/SKILL.md), the [Nidarium example](examples/nidarium/README.md) and the [Python and mixed-language example](examples/python-mixed/README.md). Documentation upkeep uses the external [documentation skills](docs/documentation-skills.md) from the sibling `nidarium-documentation` suite. Nidarium Pilot 1 is recorded in the Nidarium repository with a green 2,421-test baseline and no missed affected test. Tomefoundry/BookGenerator, a large Python repository and live GitHub status reporting are not done.

## Current slices

- `shared/scripts/impact/` exposes change detection, configuration, dependency graphs, deterministic selection, local execution, evidence and the standalone CLI. See [test impact analysis](docs/test-impact-analysis.md).

- `shared/scripts/repository-scan.js` exposes the existing bounded pattern scanner and local image-reference inspector. The caller supplies input text and paths, traverses Git, decides fixture classification and triage, and owns release policy. These patterns have known false positives and omissions; they do not validate credentials or prove an image safe. The transfer preserves source behavior from Nidarium `5e7c074c3327851a4de83807030f6030ab0f8998`, including redacted samples and its 4,000-character line cutoff.

- `shared/scripts/command-check.js` exports a bounded synchronous command probe and a required-TAP-case checker. The caller owns command selection, secrets, logging, fixture lifecycle and policy; output is returned unsanitized and must be handled accordingly. These helpers are consumed by Nidarium's existing local verifier, not an independent release gate.

- `shared/scripts/node-tap-summary.js` parses Node TAP summaries, detects named per-test timeout/cancellation entries, reconciles cancellation counts and marks incomplete or nonzero runs as failed. Copied from `scripts/verify-local.js` at Nidarium source revision `8cea5d6f09716850c87401f44365d7bb27512e6d`.
- `shared/scripts/release-sbom.js` builds a deterministic CycloneDX 1.5 software bill of materials and provenance from an npm v2/v3 lockfile and container references, flags unpinned dependencies, and verifies the canonical digest. Copied from `shared/scripts/release-sbom.js` at the same revision. It includes an exact local copy of the source `redactLog` helper needed to prevent credentials in provenance output.

Run `npm test` with Node 22 or newer. Tests use a small synthetic lockfile fixture. Source-focused SBOM tests pass 3/3; destination tests cover the copied parser and SBOM behavior.

## Boundaries and remaining work

Nidarium consumes these helpers through a private local archive and compatibility entrypoints. Nidarium retains check selection, release policy, evidence registration, scan triage and operational authority. This extraction does not establish any associated requirement as fulfilled, portable distribution, publication or state transfer. See [architecture](docs/architecture.md), [getting started](docs/getting-started.md), [migration](docs/migration.md), [requirement status](docs/requirements-status.md) and the [backlog](docs/backlog.md).

The per-UID ownership review preserves the exact Proposed statements for REQ-QA-003 and REQ-QA-008 and routes every other quality/artifact UID externally with reason and evidence. See [source inventory](docs/extraction-inventory.md), [requirement continuity](docs/requirements-index.md), and the [UID ownership review](docs/uid-ownership-review.md). The source checkout has no root LICENSE file, so this private prototype makes no licensing claim; do not redistribute or publish until the owner resolves licensing.

The command-check export includes file-backed suite capture; callers own fixture setup, output handling and release decisions.

The command-check export also supports appended file-backed process logging and a short log tail; callers control the destination and must protect its contents.

## TAP summary integrity (0.6.0)

The Node TAP summary requires exactly one safe integer for each test, pass, fail, cancelled and skipped total before reporting success. A zero exit with missing, duplicate or unsafe totals is a failed/incomplete result. This protects callers from partial capture; it does not prove the captured cases or environment meet a release policy. Nidarium consumes this private package through its local archive and compatibility entrypoint.

`git-scan/v1` scans tracked files and added Git history lines in a caller-selected checkout, returning redacted findings. The caller supplies any tracked-file exclusions and owns fixture classification, triage and release policy. Pattern scanning cannot prove the absence of secrets.

`postgres-fixture/v1` preserves Nidarium's disposable PostgreSQL 17 lifecycle and stale-fixture cleanup, with host reporting injected by the caller. It does not select verification policy or touch a supplied database URL.

`tool-discovery/v1` preserves the local verifier’s Cargo candidate order and bounded version probe; the consumer retains Rust test selection and release policy. Injected inputs permit deterministic platform tests.

`nidarium-verify-tap` runs an explicitly supplied Node TAP command and captures its result locally; see [standalone usage and limits](docs/standalone-tap.md). Callers retain command selection and release decisions.

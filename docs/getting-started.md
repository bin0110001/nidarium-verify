# Getting started

The standalone impact command is available after checkout:

```sh
node shared/scripts/nidarium-verify.js version
node shared/scripts/nidarium-verify.js init
node shared/scripts/nidarium-verify.js doctor
node shared/scripts/nidarium-verify.js plan --working-tree --config path/to/nidarium-verify.yaml
node shared/scripts/nidarium-verify.js run --working-tree --format json
node shared/scripts/nidarium-verify.js syntax --working-tree --format json
node shared/scripts/nidarium-verify.js static --working-tree --format json
node shared/scripts/nidarium-verify.js static --plan --working-tree --format json
node shared/scripts/nidarium-verify.js syntax --baseline baseline.json --working-tree --format json
node shared/scripts/nidarium-verify.js static --baseline baseline.json --working-tree --format json
node shared/scripts/nidarium-verify.js providers --format json
```

It needs a Git repository with at least one commit and a version 1 configuration. See [test impact analysis](test-impact-analysis.md). The existing TAP, scanning, SBOM and fixture helpers remain available.

`init` writes a conservative version 1 configuration from detected Node and Python tests. It runs no repository command, and it refuses to replace an existing file without `--force`. Review the generated globs and warnings before the first run. `doctor` is read-only. It reports Node, Git, the repository, the configuration, test discovery, the Python interpreter, the tool for each adapter, adapter output that is not ignored and local state.

Use Node 22 or newer and Git. No external runtime dependencies are declared. From this checkout run:

```sh
npm ci --offline --ignore-scripts
npm test
```

Real-tool tests skip when their tools are missing. `npm run test:real-tools`
installs pinned tools and runs them; see
[real-tool test setup](test-impact-adapters.md#real-tool-test-setup-0660).

The improvement-handoff comparison skips when the sibling Nidarium checkout is absent and NIDARIUM_SOURCE_DIR is unset; this is not source comparison evidence. For the complete source handoff, supply a Nidarium checkout containing the pinned Git objects and run:

```sh
node shared/scripts/check-requirement-handoff.js ../Nidarium
node shared/scripts/check-improvement-handoff.mjs --check ../Nidarium
node shared/scripts/check-command-provenance.js ../Nidarium
node shared/scripts/check-repository-scan-provenance.js ../Nidarium
```

Set NIDARIUM_SOURCE_DIR for the source-dependent test when Nidarium is not a sibling. A configured but invalid source is a failure. Fixture tests create isolated temporary data; inspect failures before cleaning any retained fixture. CI configuration is local preparation and is not evidence that hosted CI ran.

`node --test test/packed-install.test.js` checks a clean packed install. It packs this checkout, installs the tarball offline into a temporary directory, and runs the installed command. It publishes nothing.

The local standalone command is `nidarium-verify-tap --log ./check.tap -- node --test test/example.test.js`. It creates a new log and exit record; use a protected location and see [standalone TAP usage](standalone-tap.md) for required-case matching, error semantics and limitations.

## Add the skill to an agent

This repository root is the bundle. Shared code lives once in `shared/scripts/`, and the skill lives in `skills/affected-verification/` with only its own entry point:

```text
nidarium-verify/
├── shared/scripts/                  # shared runtime (single source of truth)
└── skills/affected-verification/    # SKILL.md, scripts/nidarium-verify.mjs, references/, LICENSE.txt
```

The skill entry point imports `../../../shared/scripts`, so install `shared/` and `skills/` together, keeping them side by side; copying the skill folder alone does not work. Consult the agent client's documentation for its discovery location and reload procedure. Run commands from the target project's Git working tree. For example, a project can instruct its agent:

- Before claiming a task complete, use the installed `affected-verification` skill; the CLI is the source of behavior.

The bundle needs Node 22 or newer and Git. A `.claude-plugin/plugin.json` is optional and not provided. Client discovery and installation have not been verified across clients; package distribution remains unresolved. The skill is licensed Apache-2.0 (see its LICENSE.txt); the repository README still records no root licensing claim.

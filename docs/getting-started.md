# Getting started

The standalone impact command is available after checkout:

```sh
node bin/nidarium-verify.js version
node bin/nidarium-verify.js plan --working-tree --config path/to/nidarium-verify.yaml
node bin/nidarium-verify.js run --working-tree --format json
```

It needs a Git repository with at least one commit and a version 1 configuration. See [test impact analysis](test-impact-analysis.md). The existing TAP, scanning, SBOM and fixture helpers remain available.

Use Node 22 or newer and Git. No external runtime dependencies are declared. From this checkout run:

```sh
npm ci --offline --ignore-scripts
npm test
```

The improvement-handoff comparison skips when the sibling Nidarium checkout is absent and NIDARIUM_SOURCE_DIR is unset; this is not source comparison evidence. For the complete source handoff, supply a Nidarium checkout containing the pinned Git objects and run:

```sh
node scripts/check-requirement-handoff.js ../Nidarium
node scripts/check-improvement-handoff.mjs --check ../Nidarium
node scripts/check-command-provenance.js ../Nidarium
node scripts/check-repository-scan-provenance.js ../Nidarium
```

Set NIDARIUM_SOURCE_DIR for the source-dependent test when Nidarium is not a sibling. A configured but invalid source is a failure. Fixture tests create isolated temporary data; inspect failures before cleaning any retained fixture. CI configuration is local preparation and is not evidence that hosted CI ran.

The local standalone command is `nidarium-verify-tap --log ./check.tap -- node --test test/example.test.js`. It creates a new log and exit record; use a protected location and see [standalone TAP usage](standalone-tap.md) for required-case matching, error semantics and limitations.

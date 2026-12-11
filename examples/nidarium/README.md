# Nidarium Pilot 1 example

This example shows the Node configuration and commands used for Nidarium
Pilot 1. Nidarium keeps its own project configuration and wrapper. This copy is
an example for a standalone Verify checkout; review the globs against your
repository before use.

From a Nidarium checkout with Verify as a sibling checkout:

```sh
node ../nidarium-verify/shared/scripts/nidarium-verify.js plan --working-tree
node ../nidarium-verify/shared/scripts/nidarium-verify.js run --working-tree
node ../nidarium-verify/shared/scripts/nidarium-verify.js run --base origin/master
```

The `run` command writes `.nidarium-verify/evidence.json` and
`.nidarium-verify/snapshot.json`. Add `.nidarium-verify/` to the project ignore
file.

Pilot 1 recorded a green 2,421-test baseline, a 53-file logging selection that
ran 341 tests, and 7 selected failures with no missed affected test. The
Nidarium repository holds the full record at
`docs/architecture/test-impact-pilot-1.md`.

This example is not a portable package pin and is not a required check.

# Verification evidence

## What evidence contains

`nidarium-verify run` produces `nidarium-verify-evidence/v1`:

- `verification_status`: `passed`, `failed`, `incomplete`,
  `no-tests-discovered`, `no-tests-required` or `stale-workspace`;
- scope kind, delivery flag, commits and merge base;
- workspace root, `HEAD`, content digest before and after execution, and a
  stability flag;
- configuration path, digest, version, selection policy and regression policy;
- changed files, selected tests, reasons, fallbacks, notes and counts;
- per-component execution: adapter, command summary, runs, exit codes, counts,
  duration and bounded redacted output;
- Node, Git, Python, platform, architecture and OS identity.

The content digest covers `HEAD`, the tree object and the hash of every tracked
file that differs from `HEAD` plus every untracked file, excluding
`.nidarium-verify/`. A file timestamp does not affect it. Evidence is stale
when the current digest differs, the configuration digest differs, the status
is not passed or the workspace was unstable during execution.

## Verifying evidence

```sh
nidarium-verify verify-evidence \
  --evidence .nidarium-verify/evidence.json \
  --config nidarium-verify.yaml
```

Exit code 6 means invalid or stale evidence. Add `--require-delivery` to reject
working-tree and incremental evidence.

## Status publication

The MVP does not sign evidence and does not report a GitHub status. A local run
is evidence for its author, not authority for a required check. The consumer
reports its own check from the evidence it accepts; publishing a status and
replacing a required check remain work for the consumer and for a later pilot.
Never present local evidence as proof that a required check passed.

## Retention and limits

- The MVP keeps one evidence file and one snapshot per workspace. It is a local
  convenience store, not a durable history service.
- Put `--report` outside the repository or inside `.nidarium-verify/`. A report
  written elsewhere in the repository becomes an untracked change.
- Evidence contains test output. Protect the path and retention policy.
- A snapshot is written only after a successful or no-tests-required run.
- A failed, incomplete or stale run leaves the previous snapshot in place.
- Evidence, regression cases and the snapshot are written to a temporary file
  and then renamed into place. A crash or a full disk leaves the previous file
  valid, not a partial one.
- A run holds `.nidarium-verify/run.lock` while it works. A second run stops
  with exit code 6 and does not touch the evidence or the snapshot. If a run
  crashed, its lock names the process; a lock with a dead process or no content
  is reclaimed by the next run.
- `doctor` names the run lock holder. A stale lock is a warning, because the
  next run reclaims it. A lock whose process is alive is informational, and it
  says that a run now stops with exit code 6. `doctor` removes nothing.
- Evidence from one workspace or digest must not be reused for another.

## Portable gate evidence

For proposed [REQ-AW-VERIFY](../requirements/test-impact.sdoc), import
`validateGateEvidence(expected, evidence)` from `@nidarium/verify/gate-evidence/v1`.
The [portable JSON example](../examples/gate-evidence.json) pairs an independent
plan and a clean observation for tests. In use, derive the current plan from
trusted inputs. Never read it back from the candidate evidence.

- Pin `base` to the resolved revision, `tree` to the exact tested content,
  `policy` to the gate and configuration digest, `runner` to the toolchain
  identity and `environment` to a fingerprint of relevant non-secret inputs.
  Use nonempty strings. Replan and rerun after repairs or base updates.
- Populate `selected` from the impact plan after conservative fallback and
  `mandatory` independently from host policy. Use deterministic array order,
  unique IDs per list and a nonempty union. Map suite IDs to exact, unique
  case IDs in `requiredCases`. Use a plain dictionary with own enumerable
  data properties. A null prototype is fine. Use dense arrays for suite
  and case IDs. Maps, hidden entries, getters and lists with holes make the
  plan invalid before capture. An omitted suite key requires at least one
  passing verdict with no additional name constraints.
- Snapshot that plan in `binding` when executing. The trusted host adapter
  supplies exactly one run per suite, all case verdicts and independent summary
  counts. Set `complete` only after uninterrupted capture with stable content.
  Use `passed`, `failed`, `skipped` or `cancelled`. Any skip disqualifies v1.
  Process exit alone, a TAP summary or a bounded CLI output tail cannot
  establish these facts. Keep raw logs private. Unknown fields fail closed.
- Supply plain records with own enumerable data properties and dense arrays
  throughout each observation and the pair envelope. Inherited verdicts,
  hidden fields, getters and proxies cannot establish a passing run. A run
  without a readable record leaves that suite missing. A readable run with
  invalid case evidence counts as executed but cannot pass. Validate the
  original host records before serialization, since JSON can discard fields.
  Authenticate the stored bytes separately at consumption.

The result reports `selected`, `mandatory`, `executed` (planned suites with
run records, including failures), `missing` (no run record), `valid` and
deduplicated `reasons`. Inspect the [negative fixtures](../test/gate-evidence.test.js)
for rejection codes. A stale binding invalidates the whole batch. This pure
check cannot authenticate the producer, detect evidence omitted by a dishonest
adapter, authorize delivery or publish status.

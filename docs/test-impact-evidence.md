# Verification evidence

## What evidence contains

`nidarium-verify run` produces `nidarium-verify-evidence/v1`:

- `verification_status`: `passed`, `failed`, `incomplete`,
  `no-tests-discovered`, `no-tests-required` or `stale-workspace`;
- scope kind, delivery flag, commits and merge base;
- workspace root, `HEAD`, content digest before and after execution, and a
  stability flag;
- for a staged run, a `snapshot` block with `kind: "staged-index"`, the tested
  staged index digest and the number of written files from the full staged
  index;
- configuration path, digest, version, selection policy and regression policy;
- changed files, selected tests, reasons, fallbacks, notes and counts;
- per-component execution: adapter, command summary, resolved tool identity
  (`tool: {name, version, source}`), runs, exit codes, counts, duration and
  bounded redacted output;
- timing: `selection_ms` (wall time, rounded);
- Node, Git, Python, platform, architecture and OS identity; Python also
  records its `source`.

The content digest covers `HEAD`, the tree object and the hash of every tracked
file that differs from `HEAD` plus every untracked file, excluding
`.nidarium-verify/`. A file timestamp does not affect it. Evidence is stale
when the current digest differs, the configuration digest differs, the status
is not passed or the workspace was unstable during execution.

For `run --staged`, the content digest before and after execution is the staged
index digest. The `snapshot.digest` value must match it. The status is
`stale-workspace` when the index changes during execution. `verify-evidence`
and `doctor` compare staged evidence with the current staged index, so later
unstaged edits do not make it stale, but a staged change does. A staged run
loads configuration from the staged index; `verify-evidence` compares staged
evidence with the staged configuration content, so unstaged configuration edits
do not invalidate it. Staged planning and runs ignore worktree local selection
state (regression cases, coverage map and Graphify edges); evidence selection
notes record this. `pre-commit` writes the same staged evidence with
`command: "pre-commit"`. Staged runs and `pre-commit` write
`.nidarium-verify/evidence-staged.json` by default, so they do not replace
delivery or working-tree evidence in `.nidarium-verify/evidence.json`.
`--report FILE` overrides the default path for any run, and `--no-report`
writes no evidence.

Each executed component in `execution.components[]` records a `tool` object with
`name`, `version` and `source`. `source` tells where the resolved tool came from
(`runtime`, `worktree`, `environment`, `config`, `host` or `missing`). For a
staged run, tools and installed dependencies outside the Git index come from
the worktree or host and are not covered by the staged digest.
`toolchain.python.source` records the same origin for the selected Python
interpreter. `version` can be `null` when it cannot be probed safely. A
`command` component probes its executable with `--version` or its
`version_command`; configured static checks use the same probe and report
`tools` in static run output for checks that run. `static --plan` runs no
version probes. If the configuration declares `tool_versions`, a run
checks every declared tool before execution and stops with exit code 4 on a
mismatch without writing evidence; `static` does the same before running
checks, and `doctor` reports the same values with a `tool-versions` check.

## Verifying evidence

```sh
nidarium-verify verify-evidence \
  --evidence .nidarium-verify/evidence.json \
  --config nidarium-verify.yaml
```

Use `--evidence .nidarium-verify/evidence-staged.json` to verify staged
evidence.

Exit code 6 means invalid or stale evidence. Add `--require-delivery` to reject
working-tree, staged and incremental evidence. Add `--strict-tools` to reject
any evidence when a resolved tool name, version or source for a recorded
component differs from the recorded tool, when a recorded component is absent
from the current configuration, or when the Python toolchain differs. The
strict check needs a selection configuration. For staged evidence it reads the
staged configuration when the worktree configuration is absent. The default
check does not compare tools.

## Status publication

The MVP does not sign evidence and does not report a GitHub status. A local run
is evidence for its author, not authority for a required check. The consumer
reports its own check from the evidence it accepts; publishing a status and
replacing a required check remain work for the consumer and for a later pilot.
Never present local evidence as proof that a required check passed.

## Retention and limits

- The MVP keeps one default evidence file per scope kind
  (`.nidarium-verify/evidence.json` and `.nidarium-verify/evidence-staged.json`)
  and one snapshot per workspace. It is a local convenience store, not a
  durable history service.
- Put `--report` outside the repository or inside `.nidarium-verify/`. A report
  written elsewhere in the repository becomes an untracked change.
- Evidence contains test output. Protect the path and retention policy.
- An incremental snapshot is written only after a successful or
  no-tests-required run of a non-staged scope. A staged run does not update it.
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
- `doctor` checks both evidence files. It warns with a `stale-evidence` line
  for `.nidarium-verify/evidence.json` and a `stale-staged-evidence` line for
  `.nidarium-verify/evidence-staged.json` when the recorded content changed
  since it was written. The warning is informational, because the next run
  writes new evidence. `doctor` removes nothing and keeps exit code 0.
- `doctor` compares resolved worktree tools and the Python toolchain with the
  identities recorded in `.nidarium-verify/evidence.json` and
  `.nidarium-verify/evidence-staged.json`. It reports `tool-drift` as `ok` when
  they match, and warns when name, version or source differs, when a recorded
  component is absent from the current configuration, or when the Python
  toolchain differs. For staged evidence it uses the staged configuration when
  available. `verify-evidence --strict-tools` fails with exit code 6 on the
  same drift.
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

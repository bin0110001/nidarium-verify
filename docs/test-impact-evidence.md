# Verification evidence and trusted status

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
- Node, Git, Python, platform, architecture and OS identity;
- an authority note and an optional HMAC-SHA256 signature.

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
working-tree and incremental evidence. Add `--require-trusted` with
`--signing-key-env NAME` to require a valid signature.

## Signing and the trust boundary

An HMAC key signs the canonical evidence object:

```sh
NIDARIUM_VERIFY_EVIDENCE_KEY=... nidarium-verify run \
  --working-tree --signing-key-env NIDARIUM_VERIFY_EVIDENCE_KEY
```

The key belongs to the authorized verification boundary, such as a protected
factory worker or a trusted CI job. A coding agent that edits the repository
must not hold that key or claim a required check passed. Unsigned evidence is
useful for the author and for diagnostics; it is not authority.

## GitHub status reporting

```sh
nidarium-verify report-github \
  --evidence .nidarium-verify/evidence.json \
  --repository OWNER/REPO \
  --sha <tested-commit> \
  --signing-key-env NIDARIUM_VERIFY_EVIDENCE_KEY \
  --context nidarium-verify
```

The command:

1. verifies the evidence and its content digest;
2. requires a valid signature before reporting a passing status;
3. builds `{state, context, description}` from the evidence;
4. posts a commit status to the GitHub API with `GITHUB_TOKEN` (or the
   configured token variable).

Use `--dry-run` to print the payload without sending it. The reporter does not
disable branch protection or replace existing checks. The old required checks
stay until a pilot demonstrates parity and the owner approves the protection
change.

## Retention and limits

- The MVP keeps one evidence file and one snapshot per workspace. It is a local
  convenience store, not a durable history service.
- Put `--report` outside the repository or inside `.nidarium-verify/`. A report
  written elsewhere in the repository becomes an untracked change.
- Evidence contains test output. Protect the path and retention policy.
- A snapshot is written only after a successful or no-tests-required run.
- A failed, incomplete or stale run leaves the previous snapshot in place.
- Evidence from one workspace or digest must not be reused for another.

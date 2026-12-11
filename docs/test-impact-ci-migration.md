# Replacing routine GitHub Actions test execution

Status: **proposed migration; no required check is disabled.** The MVP provides
selection, local execution and evidence. It does not publish a status. It has
not replaced a hosted check for any repository.

## Current inventory

### Nidarium Verify

`.github/workflows/ci.yml` runs on push and pull request:

- `actions/checkout@v4`;
- Node 22;
- `npm ci --offline --ignore-scripts`;
- `npm test`.

It has no database, browser, container or matrix job. It does not use impact
selection.

### Nidarium

`.github/workflows/ci.yml` has five jobs:

| Job | Current work |
| --- | --- |
| `node` (ubuntu) | PostgreSQL 17 service, StrictDoc in `.venv`, rootless Podman setup, full `npm test`, TAP retained, live Podman and StrictDoc case assertions |
| `node-windows` | Disposable PostgreSQL 17, StrictDoc in `.venv`, full `npm test`, StrictDoc case assertions |
| `brand` | `npm ci`, `brand:check`, browser brand tests, publication accessibility, plan matrix, progress and audit-count checks |
| `control-center` | Cargo tests |
| `container` | Container smoke |

The workflow preserves release, security and live-infrastructure checks. It
also asserts that specific live tests ran and did not skip.

## Migration sequence

1. **Inventory per repository.** Record every remotely executed test, build
   step, fixture, service and required protected check. Classify each as
   affected-testable, always-run, environment-only or release-only.
2. **Shadow mode.** Run `nidarium-verify plan` and `run` on the same commit as
   the existing workflow. Compare selected tests with the tests that actually
   failed or were relevant. Do not change branch protection.
3. **Parity evidence.** For representative isolated, shared-component,
   dependency, documentation and configuration changes, compare affected and
   full outcomes. Record false negatives first. Known missed affected failures
   block migration.
4. **Authorized producer.** Run verification in a protected worker or CI job.
   Store evidence and bind it to the tested commit and content digest. The
   authoring agent does not produce the required status.
5. **Report the status.** Publish the check from the authorized job, not from
   the authoring agent, and bind it to the tested SHA. Observe the new context
   alongside the existing checks.
6. **Protect and migrate.** After owner approval, make the new context required
   and remove the old test job only when the replacement is demonstrated. Keep
   unrelated release, publishing, deployment and security workflows.
7. **Monitor selection gaps.** A scheduled full regression failure missed by
   affected selection creates a selector regression case. Never move a known
   failing baseline to make a run pass.

## Guardrails

- Do not disable or weaken a required check before parity is demonstrated and
  the branch protection change is approved.
- Do not let the coding agent that changed the repository sign its own required
  status.
- Reject stale evidence after any source change.
- Record the selection policy and configuration version.
- Record toolchain and environment identity.
- Preserve fixture isolation and cleanup. The tool runs commands but does not
  create or remove external fixtures.
- Keep release, publishing, deployment and security workflows independent.

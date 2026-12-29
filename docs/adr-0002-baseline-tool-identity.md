# ADR 0002: compare configured static tool identity in baselines

- Status: Proposed for owner review; implemented in 0.75.0 as a local
  comparison rule. No release-gate authority change.
- Scope: `static --baseline FILE` and `REQ-VIMP-016`.

## Context

Configured static check output records each check's tool identity (`name`,
`version`, `source`) in its `tools` map since 0.74.0. Baseline comparison
checked provider identity, configuration digest and the Node analyzer
identity, but ignored configured tool identity. A changed linter or type
checker could make old findings look new or resolved.

## Decision

Require a configured static baseline to record a `tools` map. Each baseline
finding must refer to a check in that map. For every check that runs in both
the baseline and the current run, compare `name`, `version` and `source`. A
missing map, an invalid entry, a baseline finding without a recorded tool
identity, or a different identity for a shared check makes the baseline
incompatible. All current findings then become `indeterminate` and the command
exits 5.

A check that ran in only one run does not make the baseline incompatible.
Unchecked baseline findings stay `indeterminate` as before. Syntax baselines
keep the Node analyzer identity check already defined for `node-syntax`.

## Consequences

A tool upgrade requires a new baseline or explicit review. Old findings are
not silently classified as `resolved` or `new`. Baselines saved before 0.74.0
have no `tools` map and become incompatible until they are captured again.

Baseline trust, capture and blocking policy remain with the consumer. The
tool still reads a baseline and never writes or replaces one.

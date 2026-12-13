# Integration and rollback

Nidarium at 9c341ae8 consumes Verify 0.30.0 from a SHA-512-pinned local archive. The local checkout may contain newer documentation than that archive. Its compatibility entrypoints preserve existing imports; Nidarium retains fixture orchestration, exclusions, review decisions, evidence and release policy. Check Nidarium's extraction ledger and archive provenance for the actual installed revision.

Before changing a consumed export, compare the frozen source behavior, preserve error and output semantics, add destination and consumer tests, verify package contents and a clean offline import, and have the integration owner update the archive and lockfile together. Rollback restores the prior source compatibility entrypoints and package pin together. No state or production authority has moved; a portable install and release are not established.

Verify 0.10.0 adds an opt-in standalone Node TAP command built from the existing 0.9.0 helpers; no Nidarium command or authority changes. Rollback removes the command and restores the previous package pin.

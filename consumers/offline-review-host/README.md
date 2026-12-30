# Offline review host

**Prototype · disabled.** A standalone offline consumer for one protected assignment per database and checkpoint directory. No network service, enrollment, publication, execution grant or human approval. The independent operator installs trusted dependencies. Tests use synthetic trees and gate outcomes, simulated enrollment and scripted ADK responses.

## Integration

Use `createLedger(pool, directory, protection)` from [ledger.mjs](ledger.mjs) as the transaction provider for `createOfflineHost(options)` in [host.mjs](host.mjs). The host exposes `offline.review-host.v1`. See [integration-check.mjs](integration-check.mjs) for the complete wiring. Only the independent host may construct these capabilities.

- Supply `identity.authenticateServiceInTransaction` from Nidarium local identity with a transaction adapter, and `credential(role)` through independent private channels. Never embed tokens in a snapshot, environment inherited by a child, assignment, artifact or log.
- `resolve(db)` supplies assignment ID, distinct author/reviewer/verifier principal IDs, current repository, base, head, both trees, selection counts, trusted role policies and approved positive freshness window in milliseconds. Supply currency pins for project ID, repository ID, revision, base, candidate and integration commits and trees, plan digest, writer and approval generation. The repository identifier must match the Verify context. Re-resolve from authoritative inputs. Keep the plan digest stable across retries and rotate both role policy digests per attempt.
- `isolated(db, actors, worker)` must establish current execution separation. The reviewer and verifier must each be independent of the implementation worker, including when someone else is credited as author. `admitted(db, snapshot)` must confirm current assignment and scope. Deny on uncertainty. The operator must serialize withdrawals, issuer changes, scope updates and mandatory starts with the same lane and preserve revocations. External unsynchronized updates cannot be made atomic by this adapter.
- Install Agents offline-review.mjs and Verify from Agents' pinned loader. `observe(phase, plan, attempt)` must perform independent exact-tree verification and return the original gate evidence object. Inspect before conversion. The producer is responsible for original runner logs. The ledger stores portable gate observations, verdicts, actor generations, attempt bindings and the candidate bundle. Nonportable input produces a failure marker. Do not submit previously converted JSON as authenticated original observations.
- `approval(db, binding)` must read an existing independent decision for exactly the pins, attempt, artifact digest and ordered receipt digests. Return `{binding,row}` or null. The test double echoes inputs for positive controls only. No production approval is synthesized.
- Install Nidarium's `createReviewCurrency` unchanged. The adapter supplies `workflow.protected-reviews.v1` and `workflow.review-scopes.v1` inside the locked transaction and calls the `workflow.review-currency.v1` projection. No untrusted consumer supplies history.

Use `await host.run({stateDir,scriptFile})` with operator-owned private paths and a trusted offline replay script. Every mandatory rerun must enter here before observation. Agents receives a capture callback. The durable start fence predates either observation. Overlapping captures invalidate the active attempt. Both `pass` records and the final `approval` record carry `after` equal to the admitted start digest. Any later barrier makes that start digest stale: the run holds and a new run must record a new admitted start. A recorded attempt may be checked via `await host.consume(attempt, onAdvice)`. Consumption requires both role observations and the approval to use the same start digest, pins, principals and exact receipts, with the approval last; a missing, mixed, previous-start, conflicting or stale binding holds. Invoke only a trusted, bounded advisory consumer under the lock. Returned snapshots expire as authority at the transaction boundary. Recheck on every use. Treat exceptions, unavailable storage and hold as blocking. Never use cached advice or call the adapter reentrantly inside the consumer.

## Mandatory registry admission

The host checks [registry.mjs](registry.mjs) separately from assignment admission. Older configurations without registry inputs fail closed. Supply the authenticated worker principal ID as `snapshot.worker` and the selected receipt's lowercase SHA-256 digest as `snapshot.exportRef`. Neither value is authoritative by itself. The host binds both to the two role plans, retains the original signed body, signature, digest and public key fingerprint in the protected start record, and checks the current binding before observation, review, approval and use.

The operator supplies three read-only PostgreSQL projections under `review_registry`. The receipt database schema does not create trust sources. Grant the review host schema usage and SELECT on these projections only. Require exactly one current row per project in each view. Expose conflicts or return nothing on uncertainty. Never fall back to a previous active key or a previous matching receipt.

| View | Required fields and source |
| --- | --- |
| latest_receipt | project, body, signature, digest from the independent append-only receipt custodian |
| current_exporter | project, exporter, epoch, public_key, active, revoked from the protected current credential authority |
| confirmation | project, repository, version, receipt_digest from independent confirmation against the current installation registry |

The read-only exporter signs UTF-8 JSON in the exact field order in registry.mjs using Ed25519. The schema is `offline.registry-export.v1`. The project and repository must match trusted pins. Version and epoch are positive safe integers. Use canonical padded base64 for the signature, a PEM public key and lowercase SHA-256 of the body immediately followed by the base64 signature. The independent confirmer must check the exact receipt against current state. Never copy confirmation from the submitted export. Use canonical, independently authenticated principal IDs and reject aliases of the worker, author, reviewer or verifier.

Serialize registry updates, credential cutovers and revocations with the host lane. Preserve revoked epochs and protect all authority histories against rollback. A missing source, invalid signature, stale reference, changed issuer or withdrawal blocks use. Repeat the full review after recovery. An export cannot enroll a repository, admit an assignment, approve a review or authorize execution or publication.

[The disposable fixture](registry-fixture.mjs) models these sources with separate SQL roles in one temporary cluster. It demonstrates interface and privilege checks. It provides no evidence of independent operator custody, installation enrollment or atomic synchronization with a real registry.

## Storage and isolation

Provision [schema.sql](schema.sql) as independent owner on an empty dedicated offline PostgreSQL database. Grant the host login membership in review_host with no schema ownership, elevated role or database administration rights. Deny implementer access. Provision a separate owner-protected, monotonic checkpoint directory with create-only new files and read access for the host. Protect existing entries against replacement and deletion. The adapter hashes and exclusively creates each checkpoint before database commit. Any divergence blocks reads. Quarantine mismatches and abandoned in-progress lanes for independent reconciliation. Never delete a checkpoint to restore eligibility.

The disposable tests exercise PostgreSQL privilege restrictions, matched rollback of both stores and reconstruction after a failed withdrawal. All local stores and test keys share an account. Separate operator custody, power-loss durability and real administrative separation remain unqualified. No authority is appointed.

## Independent recovery boundary

[REQ-OFFLINE-REVIEW-004](review.sdoc) requires a signed monotonic witness and a separate append-only quarantine journal. There is no default witness, automatic enrollment or fallback to the old two-argument ledger. The host only accepts a transaction created by the protected ledger. Install the following operator-owned inputs outside the database, checkpoint restore domain, repository and worker account.

- `protection.scope` contains exactly `installation`, `repository`, `assignment`, `lane` and a positive integer `generation`. Repository and assignment must match the resolved review. Independently pin the installation and lane. Every receipt carries this scope. Earlier attempts cannot cross generations.
- `protection.quarantine` identifies a dedicated empty directory for the initial generation or the preserved journal for the current generation. Require create-only, durable entries and read access. Forbid overwrite, removal, substitution, directory aliasing and restoration by the host or receipt operator. Serialize a lane before entering the adapter. An overlapping reservation can quarantine the lane.
- `protection.publicKey` is the independent witness Ed25519 SPKI PEM. `protection.request(message)` uses an operator-authenticated channel and returns a base64 signature over the exact UTF-8 challenge. The signer must independently own the latest trusted head, outstanding reservation, withdrawal state and recovery generation. Never expose a generic signer or derive these inputs from a restored database.

### Witness protocol

The [guard](guard.mjs) writes and syncs an exclusive open record before database access. The witness must process `offline.review-head.v1` challenges atomically, verify the authorized caller and exact current scope, and persist state before acknowledging. Reject reused challenges, superseded generations and any uncertainty. Each turn has a unique ID. Never expire or abandon a pending reservation automatically.

| Phase | Required witness behavior |
| --- | --- |
| begin | Reserve only the next turn when no reservation or quarantine exists and sequence and digest match the independent head. |
| check | Immediately before advisory consumption, require the same live reservation, scope and unchanged head. |
| finish | Close the reservation only on the same head or the authorized next receipt. Persist the new head and completed turn before signing. |
| quarantine | If local journal access fails, block the named generation independently, including across reconstruction. |

The ordinary successful write path commits one receipt, confirms the head and records the signed completion. A failed append, unreadable store, rejected witness response or interrupted commit leaves an unresolved reservation or open record. A missing confirmation during consumption blocks the callback. An advisory callback has no execution authority and must tolerate an uncertain final acknowledgement. If both independent channels are inaccessible, stop and require external quarantine before restoring either. An isolated process cannot prove an outage was recorded when neither channel could persist it.

### Recovery procedure

Keep the lane disabled. Preserve originals, failed attempts, open records and signed confirmations. The independent recovery operator must reconcile the exact latest sequence, digest, pending commits and withdrawal state against external records. An old matching pair or a locally reconstructed head cannot establish currency. Do not delete journal entries, truncate history or rebuild a checkpoint from an untrusted snapshot to regain access.

Only after reconciliation may the independent operator retire the old generation, advance the generation without lowering the head, and supply a fresh protected journal. The host has no recovery or reset capability. Capture a new pair and obtain a new independent decision before use. [The test-only operator](witness-fixture.mjs) models this boundary with ephemeral keys and disposable files. It is unsuitable for real custody.

## Reproduce the isolated checks

Use Node 22, PostgreSQL 17 binaries, a prepared Python ADK environment and the existing offline dependencies. No npm install is needed. Set the following process variables to local paths.

| Variable | Tested input |
| --- | --- |
| NIDARIUM_ROOT | Nidarium dafab55bb89b8fdc76cd6120cc7485aeab7bc6a8 with pg 8.23.1 |
| AGENTS_ROOT | Agents 1740f45aa789b91e26e09082a81f53d80704b9b0 with Verify 9c3887d installed in .state |
| CURRENCY_FILE | review-currency.js with SHA-256 897de1d2dcc696beb12c65a6a06e6d1bce2a1fb23310e6b5d7a4f78934ea01d2 |
| REVIEW_PYTHON | Local Python executable with Agents replay dependencies |
| PG_BIN | PostgreSQL binary directory, defaults to PATH |

Run `npm test`. The test boots a disposable loopback cluster with random credentials, exercises the actual replay and both gates, then stops the cluster and removes its own fixture. Run `strictdoc export review.sdoc --formats html --output-dir <external-directory>` for the requirement check. See [owner scope](DECISIONS.md) and [requirements](review.sdoc).

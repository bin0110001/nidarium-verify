# Improvement requirement reference

The [manifest](improvement-requirement-references.json) pins the canonical Nidarium `REQ-CI-009` source block, acceptance record, matrix row and owner review. Verify is the proposed check-evidence provider; Nidarium retains the resolution gate and deployment evidence. The requirement remains Proposed and deferred from release. The reference does not claim implementation, acceptance or an authority transfer.

Run `node shared/scripts/check-improvement-handoff.mjs --check D:/Projects/Nidarium` and `node --test test/improvement-requirement-handoff.test.mjs`. The checker requires pinned Nidarium Git objects; it does not establish resolution policy or production verification.

## Shared development checker

Verify and Runner use the same [checker](../shared/scripts/handoff/index.mjs). The standalone private package `@nidarium/verify-handoff/v1` reads only trusted configuration supplied by each repository's script. Each repository retains its pins, owner markers, route list, acceptance expectations and manifest. The checker compares Git blobs and canonical references. It grants no authority.

Run `npm pack ./shared/scripts/handoff --ignore-scripts` to prepare the two-file development archive. For changes, bump its version and refresh the consumer development lock together. Run both original --check commands against the pinned Nidarium history before adopting the archive. Rollback restores the previous scripts and Runner development lock together.

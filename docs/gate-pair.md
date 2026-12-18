# Paired gate evidence v1

Use `@nidarium/verify/gate-pair/v1` for the [REQ-AW-VERIFY criterion](requirements-status.md#paired-verification-scope).
Verify checks two host observations locally. The consumer owns execution,
provenance, independent review and release decisions.

## Agents handoff

1. Resolve the enrolled repository identity, current base commit, candidate
   commit (`head`), candidate tree and proposed integration tree independently.
   Use full immutable identifiers. If integration conflicts or any resolution
   is uncertain, stop. Never copy these values from a submitted report.
2. Supply `policies.candidate` and `policies.integration` from trusted sources.
   Each has exactly `policy` (definition and configuration digest), `runner`,
   `environment` (relevant non-secret fingerprint), `selected`, `mandatory`
   and `requiredCases` as in [gate evidence](test-impact-evidence.md#portable-gate-evidence).
   Widen uncertain impact and include independently required suites.
3. Use the plans as immutable capture bindings. Run both roles independently
   on those trees. A base update or repair requires new observations for both.
   If a repair has no new commit identity, rotate the trusted policy generation
   for both roles. Discard incomplete capture and invalidate changed inputs.
4. Retrieve each full `nidarium-verify-gates/v1` observation from the protected
   host record for its role. Re-resolve the current context and policies before
   validation. Retain both reports, their host provenance, current plans and
   the decision. Recheck if inputs change before consuming the decision.

```js
import {planGatePair, validateGatePair} from '@nidarium/verify/gate-pair/v1';

const context = {repository, base, head, candidate, integration};
const plans = planGatePair(context, policies);
if (!plans) throw new Error('Invalid verification plan');
// The independent host captures both runs and refreshes current inputs.
const result = validateGatePair(currentContext, currentPolicies, {
  candidate: candidateObservation,
  integration: integrationObservation
});
```

Only `result.valid === true` indicates complete matching evidence. Invalid
plans yield `invalid-policy`. A malformed envelope yields `invalid-evidence`.
For `invalid-candidate` or `invalid-integration`, inspect the respective
role's reasons and selected, mandatory, executed and missing lists. Each
role's policy digest covers its trusted policy, role, repository, candidate
commit and both trees. The base, runner, environment and suite plan are
checked separately. Thus even identical trees require distinct bindings.

## Limits and reproduction

This pure check does not authenticate observations, resolve Git, measure wall-clock
age or issue permissions. A caller can forge a binding around unrelated verdicts.
An independent trusted channel or a protected host record is essential. Never
accept author-supplied reports or rely on a digest supplied alongside them.

Run `node --test test/gate-pair.test.js test/tree-pair.test.js test/gate-evidence.test.js`.
The [disposable fixture](../test/tree-pair.test.js) uses Git with
`merge-tree --write-tree`, reads immutable fixture blobs and launches host-owned
Node tests. It models a protected digest comparison and a fixed selection.
Its flat TAP reader and synthetic policies are test-only. Set
`VERIFY_PAIR_TRACE=1` with the TAP reporter to inspect synthetic observations.
[Policy regressions](../test/gate-pair.test.js) vary each role independently.

## Independent review boundary

For an offline review, the trusted host must supply information that the
v1 pair cannot authenticate. The [consumer tests](../test/independent-reference.test.js)
exercise this boundary with synthetic host records. They model Agents'
`REQ-AW-REVIEW` and `REQ-AUTO-INDEPENDENCE-001` alongside Verify's
`REQ-AW-VERIFY`. They do not implement the Agents reviewer.

- Resolve the enrolled repository, assignment, canonical author and reviewer
  identities, base, candidate and integration commits, full tree digests and
  approved policies from protected current state. Reject identity conflicts.
- Obtain two authenticated observation records for the same assignment and
  verification attempt. Each must bind its producer, role, assignment,
  attempt, integration commit and immutable evidence digest. Verify the exact
  delivered bytes against that digest before trusting parsed results. Trust
  must come from the host channel. Never accept a worker-supplied trust flag.
- Supply the complete observations under their respective roles. Bind the
  candidate commit through `head`. The integration commit, assignment,
  attempt, identities and issuer are host checks outside the v1 schema.
  Compare full identifiers and digests before any display shortening.
- Keep coverage, observed failures and unavailable evidence separate. Preserve
  Verify's verdict and inspect all delivered runs. Withhold a positive
  recommendation for any failure or uncertainty. Recheck at consumption.
  A positive recommendation applies only to the reviewed scope and cannot
  waive checks, replace human approval or authorize merge or release.

| Independent change | Verify v1 result | Host review |
| --- | --- | --- |
| Untrusted issuer with unchanged observations | Pair still consistent | Abstain |
| Missing current integration tree | `invalid-policy` | Abstain |
| Changed candidate tree | `stale-tree` on candidate, both roles invalid | Reject |
| Changed integration tree | `stale-tree` on integration, both roles invalid | Reject |
| Changed base | `stale-base` on both roles | Reject |
| Changed approved plan digest for both roles | `stale-policy` on both roles | Reject |

Missing integration observations or observation bindings yield
`invalid-evidence` for integration. Abstain when the evidence or its
provenance is unavailable. Reject conflicting assignments, mixed attempts
and contradictory bindings. Retain the assignment and attempt IDs, reviewed
bindings, bounded reason codes and scope with the host disposition.

Run `node --test test/independent-reference.test.js` for the synthetic matrix.
For an offline archive replay, install the pinned archive in a disposable
ES module project and copy the test and `examples/gate-evidence.json` with
their relative paths intact. Import the test's `exercise` helper from a test
driver and call it with a label and the clean traced pair from the disposable
fixture above. The host simulation records the raw validator result separately
from its trust decision for comparison. Its identity strings, issuer names
and in-memory digest records are fixture data, never authentication.

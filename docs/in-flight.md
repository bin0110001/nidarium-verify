# Active gate sharing v1

`@nidarium/verify/in-flight/v1` is an opt-in, process-local library for [trusted profiles](../requirements/autonomy.sdoc). It resolves the existing trusted profile independently for every request. It has no persistent cache, shell runner, release decision or evidence registry.

## Trusted profile evidence

For REQ-AUTO-PROFILE-001, supply repository-relative Git paths with forward slashes and no empty, dot or parent segments. Absolute paths, drive prefixes, backslashes and NUL are rejected. Supply tool names as an array of exact identifiers. A root `package.json` needs an approved manifest digest, a nonblank test script string, Node and npm. Python files require Python. Only approved commands may run. The manifest script is evidence for selection and never supplies the command.

The standalone `trusted-profile/v1` validator checks the base and tree IDs, policy digest and a nonempty list of distinct supported gates before comparing the receipt. Derive the expected profile independently from trusted inputs. Matching fields alone cannot prove the file list is complete, authenticate a receipt or establish freshness. The in-flight verifier separately binds the candidate and integration trees and checks execution age.

## Host contract

Create one instance per trust boundary. The host owns both callbacks and supplies the monotonic clock only for controlled tests. Treat request data, file names and manifest scripts as untrusted.

```js
import {createGateVerifier} from '@nidarium/verify/in-flight/v1';

const verifier = createGateVerifier({authorize, launch});
const receipt = await verifier.submit(request, {signal});
```

`authorize(request)` synchronously checks the caller’s existing execution permission and resolves the approved configuration against the actual immutable inputs. Return null to deny. Do not return the request itself or let a project manifest populate approval fields. Each grant must be a cloneable data object.

| Field | Required meaning |
| --- | --- |
| `immutable` | Exactly true. The host pins the executable, inputs, environment and configuration for the whole run. A mutable checkout or an unenforced claim of immutability is unsuitable. |
| `repository`, `toolchain`, `environment` | Lowercase SHA-256 identities from the host. Include repository namespace, resolved executable identities and versions, and every execution-affecting environment input in the appropriate digest. |
| `base`, `candidate`, `integration` | Lowercase 40-character Git IDs for the base revision, candidate tree and tested integration tree. |
| `files`, `tools`, `manifest` | File list for the tested tree, available tool names and exact package manifest text if present. The existing profile resolver checks the approved manifest hash and mandatory gate set. |
| `approved.id`, `approved.policy` | Trusted profile identifier and SHA-256 digest of the applicable verification policy, including authority constraints. |
| `approved.maxAgeMs` | Positive integer up to 2147483647. Bounds age from launch through delivery and limits execution time. No default. |
| `approved.gates`, `approved.commands` | Required Node and/or Python gate IDs (`node`, `python`) and an exact mapping to nonempty arrays of executable and argument strings. |
| `approved.manifest` | SHA-256 of approved package manifest text for Node. |

`launch({gate, executionId, binding, command, signal})` starts only the approved gate on the pinned snapshot. Resolve its argv directly against the trusted toolchain. Do not use a shell or execute project-supplied strings. Honor the abort signal for timeout or last-subscriber cancellation. Return a handle synchronously with both members below.

- `isRunning()` returns true only while that exact execution is live. Update liveness before settling the promise. A false or uncertain value prevents joining.
- `done` is a fresh Promise for this execution. Resolve to `passed` only after complete mandatory success, or to `failed`, `interrupted` or `timeout`. Rejections fail. Other outcomes are incomplete. Never supply an old result. Within one verifier, returning the same promise from another launch makes that launch incomplete, even across invalidation or a change of gate. Joining an active job does not launch it again. The verifier tracks promise identities weakly. It cannot detect a host wrapping an old verdict in a new promise.

## Revocation and freshness

If the host detects any change to pinned inputs, trusted definitions or authorization, call `verifier.invalidate()` immediately. This revokes all pending decisions on that instance, even if the last child just closed. It signals active executions to stop. Submit again only after the host has secured a new immutable snapshot. Cancelling a single subscriber uses its request signal instead.

The verifier measures age from the original launch. A non-finite, unavailable or backward clock makes pending and subsequent decisions incomplete. A clock failure during a nested request also affects the outer request. A later valid sample cannot restore eligibility. Create a new verifier after restoring a reliable monotonic clock.

## Evidence and limits

Each request receives an independent ID, arrival and decision times, status and, when resolved, input binding and gate results. Once the profile resolves, results follow mandatory gate order. If cancellation, revocation or clock failure stops acquisition, each gate the request neither started nor joined has outcome `not-started`, null execution ID, null times and age, and both `joined` and `fresh` false. This says nothing about another request’s work. Unresolved or denied requests have no trusted gate list and return empty results. Each acquired result includes execution ID, whether it joined, start and attachment times, end when known, age, freshness and outcome. Times are monotonic milliseconds within this host. Evidence includes digests instead of argv, manifest text and environment values. It is local and unsigned. Only a `passed` decision with the full required gate list represents local success.

Each gate result has two outcome fields. `executionOutcome` records the terminal result known to the verifier when the subscriber leaves or receives its decision. It is `null` for unstarted gates and for work still running for another subscriber at departure. In those cases `end` is also `null`. The request's `outcome` includes cancellation, revocation and expiry. For example, an observed failure remains visible after cancellation, and an observed pass may have expired. Never use `executionOutcome` alone to establish success.

Sharing is per gate. An already finished gate starts again even if another gate remains live. An expired execution cannot satisfy a later request. A subscriber leaving does not stop work needed by others. Missing input assurance yields incomplete evidence. The API relies on the host for the truth of the immutable snapshot, liveness and terminal result. It does not monitor files or detect a host violating that contract.

## Verification coverage

Run `node --test test/in-flight.test.js test/trusted-profile.test.js`. The [regressions](../test/in-flight.test.js) cover the [REQ-AUTO-PROFILE-002 criteria](../requirements/autonomy.sdoc) at the library boundary.

| Criterion | Observable result |
| --- | --- |
| AC-01 | Equivalent requests share one live execution per gate. |
| AC-02 | A different repository, base, candidate, integration tree or profile starts both gates again. |
| AC-03 | A different executable, argument, toolchain, environment or policy prevents sharing. |
| AC-04 | Joining preserves age. Completed and expired checks cannot satisfy new requests. A repeated completion promise is rejected. |
| AC-05 | Each subscriber needs authorization. A changed manifest cannot supply executable arguments. |
| AC-06 | Missing tools, malformed profiles, ambiguous file paths, extra required gates, reused completion promises, skips and incomplete outcomes prevent success. |
| AC-07 | Mutable grants are refused. Revocation invalidates pending requests through decision time. |
| AC-08 | Failures, interruptions, timeouts and rejected promises affect all dependents. |
| AC-09 | Separate request IDs and independent evidence objects identify shared execution IDs. Interrupted acquisition accounts for every mandatory gate. Cancellation, revocation and expiry preserve known execution results without attributing later completions to departed subscribers. |
| AC-10 | Either subscriber can cancel. Only the last departure stops orphaned work. Cancellation during a liveness check prevents both a join and a replacement launch. Cancellation during the final time check prevents delivery of a passing decision to that subscriber. |
| AC-11 | Unknown liveness forces an independent execution. Missing identity or unreliable time prevents success. |
| AC-12 | Denial cannot be bypassed by joining. Unsupported mandatory checks block execution. Release decisions remain external. |

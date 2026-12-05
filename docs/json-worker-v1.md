# Bounded JSON worker v1

`@nidarium/verify/json-worker/v1` runs a caller-selected trusted executable and arguments with a caller-provided environment, JSON input and result validator. It ignores standard error, limits captured standard output and runtime, kills a child when a bound is exceeded, and reports the caller-supplied generic unavailable error for child, parse or validation failures. Defaults preserve the Nidarium StrictDoc preflight's 150-second and 4,096-byte bounds.

The caller owns command selection, input size and semantics, environment filtering, authorization, output validation, evidence and policy. This is not a sandbox and cannot guarantee termination of descendants. The transfer preserves the preflight's behavior and does not move repository, requirement, artifact or state authority. Rollback restores the caller's prior transport and package pin together.

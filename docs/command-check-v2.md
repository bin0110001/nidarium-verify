# Exact required TAP cases

`command-check/v2` retains the other v1 command utilities and checks each caller-supplied required case against the entire top-level TAP title. Missing, duplicate, failed, skipped and TODO cases are problems. Indented subtest lines do not satisfy a top-level requirement. The existing `command-check/v1` substring matcher is unchanged for compatibility.

The standalone command supports repeatable `--require-exact TITLE` alongside its existing substring-based `--require TITLE`. Both checks must pass if both are supplied. Caller-selected titles and captured output remain caller-owned; this does not validate runner authenticity, nested-case semantics, fixture quality, test environment or release policy. Node TAP is the intended input. REQ-QA-008 remains Proposed and release-deferred.

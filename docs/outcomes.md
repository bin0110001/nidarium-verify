# Scanner and runner outcomes v1

The private `@nidarium/verify/outcomes/v1` export classifies normalized local reports for [REQ-QA-003 and REQ-QA-008](../requirements/quality.sdoc). The host supplies the process termination, capture completeness and a report from its trusted provider adapter. These functions run no commands, retain no logs and grant no release authority.

```js
import {scanner, runner} from '@nidarium/verify/outcomes/v1';

const findings = scanner({clean: [0], findings: [1]}, {
  end: 'exit', exit: 1, complete: true,
  report: {completed: true, error: false, findingCount: 2}
});
// {status: 'findings', count: 2}

const tests = runner({
  end: 'exit', exit: 0, complete: true,
  report: {total: 2, passed: 2, failed: 0, skipped: 0, errors: 0}
});
// {status: 'passed', count: 2}
```

## Capture contract

Use exactly the fields shown. Keep an unavailable exit or report as `null` when recording an interruption. A normal exit requires an integer exit code from 0 through 255 and `complete: true`. Missing, malformed or extra fields cannot establish success. Counts must be nonnegative safe integers.

| Observation | Result |
| --- | --- |
| `end` is `cancelled`, `timeout`, `signal`, `spawn-error` or `output-limit` | `execution-failure` with that reason, even if partial output looks successful |
| Unknown termination, incomplete capture or malformed input | `incomplete` with a reason |
| Unexpected scanner exit or explicit provider error | `execution-failure` |
| Completed scanner report with an allowed exit for the reported count | `clean` for zero or `findings` for positive counts |
| Exit allowed only for the opposite scanner outcome | `incomplete` with `contradictory-exit` |
| Runner reports errors, or exits nonzero without failed verdicts | `execution-failure` |
| Complete, reconciled runner summary with failed verdicts | `failed` even on exit zero |
| Empty, skipped or contradictory required verdicts | `incomplete` |
| All required verdicts passed and process exited zero | `passed` |

The scanner policy comes from trusted host configuration. Both exit lists must be nonempty. A scanner that reports findings on exit zero can use `{clean: [0], findings: [0]}`. Never let a report supply its own policy. The provider must explicitly indicate completion and absence of error.

The strict runner contract requires `total = passed + failed + skipped`. The `errors` field represents execution problems. Skips alone cannot satisfy required cases. This opt-in policy is separate from the [pytest adapter](test-impact-adapters.md), which describes the command outcome and preserves skipped counts. Use [gate evidence](test-impact-evidence.md#portable-gate-evidence) for named case requirements and tree binding. Hosts still own provider parsing, authentication, selection and release decisions.

Run `node --test test/outcomes.test.js` for [examples and rejection cases](../test/outcomes.test.js).

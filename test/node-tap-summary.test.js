import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeNodeSuite, interruption} from '../shared/scripts/node-tap-summary.js';

const tap = ({tests, pass, fail, cancelled, skipped}, ...entries) => [
  'TAP version 13',
  `1..${tests}`,
  ...entries,
  `# tests ${tests}`,
  `# pass ${pass}`,
  `# fail ${fail}`,
  `# cancelled ${cancelled}`,
  `# skipped ${skipped}`
].join('\n');

const entry = (title, failureType, error, indent = '') => [
  `${indent}not ok 445 - ${title}`,
  `${indent}  ---`,
  `${indent}  duration_ms: 31013.0179`,
  `${indent}  type: 'test'`,
  `${indent}  location: 'test/external-mapping-command-postgres.test.js:14:1'`,
  `${indent}  failureType: '${failureType}'`,
  `${indent}  error: '${error}'`,
  `${indent}  code: 'ERR_TEST_FAILURE'`,
  `${indent}  ...`
].join('\n');

test('a cancelled test fails the node suite summary instead of showing no failures', () => {
  // A run like 2026-12-03: one test stopped at its own timeout, TAP still says zero failures.
  const summary = summarizeNodeSuite({status: 1, tap: tap({tests: 1889, pass: 1865, fail: 0, cancelled: 1, skipped: 23})});
  assert.equal(summary.counts.cancelled, 1);
  assert.equal(summary.counts.fail, 0);
  assert.equal(summary.failed, true);
  assert.equal(summary.cancellationMismatch, 1);
  assert.equal(summary.detail, '1865 pass, 0 fail, 1 cancelled, 23 skipped of 1889; 1 counted cancellation with no TAP entry naming it');
});

test('a cancelled test fails the summary even when the runner exits zero', () => {
  assert.equal(summarizeNodeSuite({status: 0, tap: tap({tests: 2, pass: 1, fail: 0, cancelled: 1, skipped: 0})}).failed, true);
});

test('a complete run reports zero cancelled and passes', () => {
  const summary = summarizeNodeSuite({status: 0, tap: tap({tests: 2, pass: 2, fail: 0, cancelled: 0, skipped: 0})});
  assert.equal(summary.failed, false);
  assert.equal(summary.detail, '2 pass, 0 fail, 0 cancelled, 0 skipped of 2');
});

test('a cancelled test is named in the summary, not only counted', () => {
  const summary = summarizeNodeSuite({status: 1, tap: tap(
    {tests: 1889, pass: 1865, fail: 0, cancelled: 1, skipped: 23},
    entry('local owner can discover and revoke mappings without OIDC or a web origin', 'testTimeoutFailure', 'test timed out after 30000ms')
  )});
  assert.deepEqual(summary.cancelledTests, ['local owner can discover and revoke mappings without OIDC or a web origin']);
  assert.equal(summary.cancellationMismatch, 0);
  assert.equal(summary.detail, '1865 pass, 0 fail, 1 cancelled, 23 skipped of 1889; cancelled: local owner can discover and revoke mappings without OIDC or a web origin');
});

test('a completed failure block does not leak its title into later TAP metadata', () => {
  const summary = summarizeNodeSuite({status: 1, tap: tap(
    {tests: 1, pass: 0, fail: 0, cancelled: 1, skipped: 0},
    `${entry('one timed-out test', 'testTimeoutFailure', 'timeout')}\n  failureType: 'testTimeoutFailure'`
  )});
  assert.deepEqual(summary.cancelledTests, ['one timed-out test']);
  assert.equal(summary.cancellationMismatch, 0);
});

test('a child cancelled by its parent is named and its parent is not', () => {
  const summary = summarizeNodeSuite({status: 1, tap: tap(
    {tests: 2, pass: 0, fail: 1, cancelled: 1, skipped: 0},
    [entry('a child that is cancelled by its parent', 'cancelledByParent', 'test did not finish before its parent and was cancelled', '    '), entry('a parent that finishes before its child', 'subtestsFailed', '1 subtest failed')].join('\n')
  )});
  assert.deepEqual(summary.cancelledTests, ['a child that is cancelled by its parent']);
  assert.equal(summary.detail, '0 pass, 1 fail, 1 cancelled, 0 skipped of 2; cancelled: a child that is cancelled by its parent');
});

test('a file-level container whose subtests failed is not named, its cancelled child is', () => {
  // Node 22 flattens file-level containers in this repository, so the runner's
  // container layout is written out: children first, then the container entry
  // that reports subtestsFailed, each entry with its own number and location.
  const fixture = [
    'TAP version 13',
    '# Subtest: test/container-fail.test.js',
    '    # Subtest: a test that times out',
    '    not ok 1 - a test that times out',
    '      ---',
    '      duration_ms: 109.2432',
    "      type: 'test'",
    "      location: 'test/container-fail.test.js:7:1'",
    "      failureType: 'testTimeoutFailure'",
    "      error: 'test timed out after 100ms'",
    "      code: 'ERR_TEST_FAILURE'",
    '      ...',
    '    # Subtest: a test that fails',
    '    not ok 2 - a test that fails',
    '      ---',
    '      duration_ms: 0.1318',
    "      type: 'test'",
    "      location: 'test/container-fail.test.js:3:1'",
    "      failureType: 'testCodeFailure'",
    "      error: 'boom'",
    "      code: 'ERR_TEST_FAILURE'",
    '      ...',
    '    1..2',
    'not ok 1 - test/container-fail.test.js',
    '  ---',
    '  duration_ms: 1120.5',
    "  type: 'test'",
    "  location: 'test/container-fail.test.js:1:1'",
    "  failureType: 'subtestsFailed'",
    "  error: '2 subtests failed'",
    "  code: 'ERR_TEST_FAILURE'",
    '  ...',
    '1..1',
    '# tests 3',
    '# pass 0',
    '# fail 2',
    '# cancelled 1',
    '# skipped 0'
  ].join('\n');
  const summary = summarizeNodeSuite({status: 1, tap: fixture});
  assert.deepEqual(summary.cancelledTests, ['a test that times out']);
  assert.equal(summary.cancellationMismatch, 0);
  assert.equal(summary.failed, true);
  assert.equal(summary.detail, '0 pass, 2 fail, 1 cancelled, 0 skipped of 3; cancelled: a test that times out');
});

test('a counted cancellation named by no TAP entry is flagged', () => {
  // A failure type this script does not know yet must not hide the cancellation.
  const summary = summarizeNodeSuite({status: 1, tap: tap(
    {tests: 3, pass: 2, fail: 0, cancelled: 1, skipped: 0},
    entry('a test cancelled for an unknown reason', 'someFutureCancellation', 'test was cancelled')
  )});
  assert.deepEqual(summary.cancelledTests, []);
  assert.equal(summary.cancellationMismatch, 1);
  assert.equal(summary.detail, '2 pass, 0 fail, 1 cancelled, 0 skipped of 3; 1 counted cancellation with no TAP entry naming it');
});

test('a named cancellation is not flagged as unnamed', () => {
  const summary = summarizeNodeSuite({status: 1, tap: tap(
    {tests: 3, pass: 1, fail: 0, cancelled: 2, skipped: 0},
    [entry('a test that times out', 'testTimeoutFailure', 'test timed out after 100ms'), entry('a test cancelled for an unknown reason', 'someFutureCancellation', 'test was cancelled')].join('\n')
  )});
  assert.equal(summary.cancellationMismatch, 1);
  assert.equal(summary.detail, '1 pass, 0 fail, 2 cancelled, 0 skipped of 3; cancelled: a test that times out; 1 counted cancellation with no TAP entry naming it');
});

test('a run cut off before its summary fails and keeps the cancelled tests it parsed', () => {
  // The 13:20 run on 2026-12-03 was stopped with four timeouts and no summary at all.
  const summary = summarizeNodeSuite({status: null, tap: entry('a test that times out', 'testTimeoutFailure', 'test timed out after 30000ms'), interruption: 'the run was killed by SIGKILL'});
  assert.equal(summary.counts.tests, null);
  assert.equal(summary.failed, true);
  assert.deepEqual(summary.cancelledTests, ['a test that times out']);
  assert.equal(summary.detail, 'no TAP summary; cancelled: a test that times out; the run was killed by SIGKILL');
});

test('a name the cancelled count does not include is flagged', () => {
  const summary = summarizeNodeSuite({status: 1, tap: tap(
    {tests: 3, pass: 1, fail: 0, cancelled: 1, skipped: 0},
    [entry('a test that times out', 'testTimeoutFailure', 'test timed out after 100ms'), entry('a child cancelled by its parent', 'cancelledByParent', 'cancelled', '    ')].join('\n')
  )});
  assert.equal(summary.cancellationMismatch, -1);
  assert.equal(summary.detail, '1 pass, 0 fail, 1 cancelled, 0 skipped of 3; cancelled: a test that times out; a child cancelled by its parent; 1 named cancellation beyond the 1 counted');
});

test('interruption names a timed-out run', () => {
  assert.equal(interruption({error: {code: 'ETIMEDOUT'}}), 'the run timed out after 45 minutes');
});

test('interruption names an over-long capture', () => {
  assert.equal(interruption({error: {code: 'ENOBUFS'}}), 'the run printed more than the capture buffer holds');
});

test('interruption names a killed run and leaves a plain result alone', () => {
  assert.equal(interruption({signal: 'SIGKILL'}), 'the run was killed by SIGKILL');
  assert.equal(interruption({error: {code: 'ENOENT'}, signal: null}), '');
  assert.equal(interruption({status: 1}), '');
});



test('a zero exit cannot hide missing, duplicate, or unsafe TAP summary totals', () => {
 const complete = tap({tests: 1, pass: 1, fail: 0, cancelled: 0, skipped: 0});
 for (const name of ['tests', 'pass', 'fail', 'cancelled', 'skipped']) {
  const missing = complete.replace(new RegExp('^# ' + name + ' [0-9]+\\n?', 'm'), '');
  assert.equal(summarizeNodeSuite({status: 0, tap: missing}).failed, true, name + ' missing');
  assert.equal(summarizeNodeSuite({status: 0, tap: complete + '\n# ' + name + ' 0'}).failed, true, name + ' duplicated');
  assert.equal(summarizeNodeSuite({status: 0, tap: complete.replace(new RegExp('^# ' + name + ' [0-9]+', 'm'), '# ' + name + ' 9007199254740992')}).failed, true, name + ' unsafe');
 }
 assert.equal(summarizeNodeSuite({status: 0, tap: complete.replaceAll('\n', '\r\n')}).failed, false);
});

test('known runner errors are named and keep the suite failed', () => {
  const summary = summarizeNodeSuite({status: 1, tap: tap({tests: 3, pass: 0, fail: 3, cancelled: 0, skipped: 0},
    entry('boom', 'uncaughtException', 'x'), entry('late', 'unhandledRejection', 'y'), entry('hook', 'hookFailed', 'z'))});
  assert.equal(summary.failed, true);
  assert.deepEqual(summary.runnerErrors.map((item) => item.type), ['uncaughtException', 'unhandledRejection', 'hookFailed']);
  assert.match(summary.detail, /runner errors: boom \(uncaughtException: an exception escaped the test\)/);
});

test('an ordinary assertion failure and a cancellation are not runner errors', () => {
  const summary = summarizeNodeSuite({status: 1, tap: tap({tests: 2, pass: 0, fail: 1, cancelled: 1, skipped: 0},
    entry('plain', 'testCodeFailure', 'a'), entry('slow', 'testTimeoutFailure', 't'))});
  assert.deepEqual(summary.runnerErrors, []);
  assert.deepEqual(summary.cancelledTests, ['slow']);
});

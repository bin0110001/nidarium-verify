const cancellationTypes = /^(testTimeoutFailure|cancelledByParent)$/;

// Node records test timeouts and parent-cancelled children under # cancelled,
// not # fail. Parse the YAML block following each not ok line to name these
// cases, but do not treat a file-level subtestsFailed as another cancellation.
function tapCount(tap, name) {
  const matches = [...tap.matchAll(new RegExp('^# ' + name + ' (\\d+)\\r?$', 'gm'))];
  if (matches.length !== 1) return null;
  const count = Number(matches[0][1]);
  return Number.isSafeInteger(count) ? count : null;
}

function tapCancelled(tap) {
  const titles = [];
  let title = null;
  for (const line of tap.split(/\r?\n/)) {
    const entry = /^\s*not ok \d+ - (.+)$/.exec(line),
      failure = /^\s*failureType: '([^']+)'$/.exec(line);
    if (entry) title = entry[1];
    else if (failure && title && cancellationTypes.test(failure[1])) titles.push(title);
    else if (/^\s*\.\.\.\s*$/.test(line)) title = null;
  }
  return titles;
}

// Count cancellations and reconcile them with named cancelled TAP entries.
// An incomplete summary or nonzero exit is a failure, even if # fail is zero.
export function summarizeNodeSuite({status, tap, interruption = ''}) {
  const counts = {tests: tapCount(tap, 'tests'), pass: tapCount(tap, 'pass'), fail: tapCount(tap, 'fail'), cancelled: tapCount(tap, 'cancelled'), skipped: tapCount(tap, 'skipped')},
    cancelledTests = tapCancelled(tap),
    complete = Object.values(counts).every(count => count !== null),
    mismatch = complete && counts.cancelled !== null ? counts.cancelled - cancelledTests.length : 0;
  return {
    counts,
    cancelledTests,
    cancellationMismatch: mismatch,
    failed: !complete || status !== 0 || counts.fail > 0 || counts.cancelled > 0,
    detail: (complete ? `${counts.pass} pass, ${counts.fail} fail, ${counts.cancelled} cancelled, ${counts.skipped} skipped of ${counts.tests}` : 'no TAP summary')
      + (cancelledTests.length ? `; cancelled: ${cancelledTests.join('; ')}` : '')
      + (mismatch > 0 ? `; ${mismatch} counted cancellation${mismatch === 1 ? '' : 's'} with no TAP entry naming ${mismatch === 1 ? 'it' : 'them'}` : '')
      + (mismatch < 0 ? `; ${-mismatch} named cancellation${mismatch === -1 ? '' : 's'} beyond the ${counts.cancelled} counted` : '')
      + (interruption ? `; ${interruption}` : '')
  };
}

export function interruption(result) {
  if (result.error?.code === 'ETIMEDOUT') return 'the run timed out after 45 minutes';
  if (result.error?.code === 'ENOBUFS') return 'the run printed more than the capture buffer holds';
  return result.signal ? `the run was killed by ${result.signal}` : '';
}


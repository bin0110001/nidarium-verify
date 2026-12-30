export function benchmarkSelection(cases, select, clock = () => performance.now()) {
  return cases.map((caseItem) => {
    const before = clock();
    const result = select(caseItem.input);
    const after = clock();
    const selectedPaths = result.tests.map((test) => test.path);
    const misses = caseItem.failed.filter((path) => !selectedPaths.includes(path));
    const reduction = result.total_count === 0 ? 0 : 1 - result.tests.length / result.total_count;
    return { latencyMs: after - before, reduction, misses, fallbacks: result.fallbacks.length };
  });
}

export function formatPlan(plan, {executed = false} = {}) {
  const lines = [`nidarium-verify plan (${plan.mode})`];
  const scope = plan.scope;
  const scopeParts = [scope.kind];
  if (scope.head) scopeParts.push(`HEAD ${scope.head.slice(0, 12)}`);
  if (scope.base) scopeParts.push(`base ${scope.base.slice(0, 12)}`);
  if (scope.merge_base) scopeParts.push(`merge-base ${scope.merge_base.slice(0, 12)}`);
  if (scope.snapshot_head) scopeParts.push(`snapshot ${scope.snapshot_head.slice(0, 12)}`);
  lines.push(`Scope: ${scopeParts.join(', ')}${scope.delivery ? ' (delivery scope)' : ''}`);
  if (scope.incremental) lines.push('Scope note: incremental validation is not delivery validation.');
  lines.push(`Changed files: ${plan.changes.length}`);
  const shownChanges = plan.changes.slice(0, 25);
  for (const change of shownChanges) {
    lines.push(`  ${change.status} ${change.path}${change.old_path ? ` (from ${change.old_path})` : ''}`);
  }
  if (plan.changes.length > shownChanges.length) {
    lines.push(`  ... ${plan.changes.length - shownChanges.length} more changes`);
  }
  lines.push(`Selected ${plan.selection.selected_count} of ${plan.selection.total_count} tests (${plan.selection.excluded_count} excluded)`);
  lines.push(`Selection time: ${plan.timing.selection_ms} ms`);
  if (plan.staged) {
    lines.push(plan.staged.supported
      ? 'Staged run: supported'
      : `Staged run: unsupported adapter(s) ${plan.staged.unsupported_adapters.join(', ')}; run --staged and pre-commit will fail with exit 4`);
  }
  const shownTests = plan.selection.tests.slice(0, 25);
  for (const test of shownTests) {
    const reasons = test.reasons.map((reason) => reason.rule).join(', ');
    lines.push(`  ${test.path} [${reasons}]`);
  }
  if (plan.selection.tests.length > shownTests.length) {
    lines.push(`  ... ${plan.selection.tests.length - shownTests.length} more`);
  }
  if (plan.selection.fallbacks.length > 0) {
    lines.push('Fallbacks:');
    for (const fallback of plan.selection.fallbacks) {
      lines.push(`  ${fallback.rule}: ${fallback.detail} (${fallback.tests} tests)`);
    }
  }
  if (plan.selection.notes.length > 0) {
    lines.push('Notes:');
    for (const note of plan.selection.notes) lines.push(`  ${note}`);
  }
  if (plan.selection.triggers?.length > 0) {
    lines.push(`Full-suite triggers: ${plan.selection.triggers.map((entry) => `${entry.path} (${entry.pattern})`).join('; ')}`);
  }
  lines.push(plan.selection.selected_count === 0
    ? 'Result: no tests required by this selection.'
    : executed ? `Result: ${plan.selection.selected_count} test(s) selected for execution.` : 'Result: planned only; no tests were executed.');
  return `${lines.join('\n')}\n`;
}

const MAX_LISTED = 10;

// A failed staged run points at the failed tests, the staged changes and the
// next action so the developer can fix the staged content and rerun.
function stagedFailureGuidance(evidence) {
  const lines = [];
  const failed = evidence.execution.components.flatMap((component) => component.failed_tests ?? []);
  if (failed.length > 0) {
    lines.push('Failed tests:');
    for (const name of failed.slice(0, MAX_LISTED)) lines.push(`  ${name}`);
    if (failed.length > MAX_LISTED) lines.push(`  ... ${failed.length - MAX_LISTED} more`);
  } else if (evidence.verification_status === 'failed') {
    const components = evidence.execution.components
      .filter((component) => component.status === 'failed')
      .map((component) => component.component);
    lines.push(`Failed components: ${components.join(', ')}`);
  }
  const changes = evidence.changes ?? [];
  if (changes.length > 0) {
    const shown = changes.slice(0, MAX_LISTED).map((change) => `${change.status} ${change.path}${change.old_path ? ` (from ${change.old_path})` : ''}`);
    lines.push(`Staged changes: ${shown.join(', ')}${changes.length > shown.length ? `, ... ${changes.length - shown.length} more` : ''}`);
  }
  if (evidence.verification_status === 'stale-workspace') {
    lines.push('Next step: the staged index changed during the run. Run nidarium-verify pre-commit again when staging is complete.');
  } else if (evidence.verification_status === 'failed') {
    lines.push('Next step: fix the failure, stage the fix, then run nidarium-verify pre-commit again.');
  } else {
    const reasons = evidence.execution.components.map((component) => component.reason).filter(Boolean);
    lines.push(`Next step: resolve the reported problem${reasons.length > 0 ? ` (${reasons.join('; ')})` : ''}, then run nidarium-verify pre-commit again.`);
  }
  return lines;
}

export function formatRun({plan, evidence, evidenceFile, snapshot}) {
  const lines = [formatPlan(plan, {executed: true}).trimEnd()];
  lines.push('');
  lines.push(`Execution: ${evidence.verification_status} in ${evidence.execution.duration_ms} ms`);
  for (const component of evidence.execution.components) {
    lines.push(`  ${component.component} (${component.adapter}): ${component.status}`);
    for (const run of component.runs) {
      lines.push(`    ${run.status}${run.exit_code === undefined ? '' : ` exit ${run.exit_code}`}${run.detail ? ` — ${run.detail}` : ''}${run.counts ? ` ${JSON.stringify(run.counts)}` : ''}`);
    }
  }
  if (evidence.verification_status === 'stale-workspace') {
    lines.push(evidence.snapshot?.kind === 'staged-index'
      ? 'The staged index changed during execution. The evidence is invalid and no snapshot was written.'
      : 'The workspace changed during execution. The evidence is invalid and no snapshot was written.');
  }
  if (evidence.snapshot?.kind === 'staged-index' && !['passed', 'no-tests-required'].includes(evidence.verification_status)) {
    lines.push(...stagedFailureGuidance(evidence));
  }
  if (evidence.snapshot?.kind === 'staged-index') lines.push(`Tested staged snapshot: ${evidence.snapshot.digest}`);
  if (evidenceFile) lines.push(`Evidence: ${evidenceFile}`);
  else lines.push('Evidence was not written (--no-report).');
  if (snapshot) lines.push(`Incremental snapshot: ${snapshot}`);
  return `${lines.join('\n')}\n`;
}

export function formatExplain(result) {
  const lines = [
    `nidarium-verify explain ${result.file}`,
    `Classification: ${result.classification}`,
    `Components: ${result.components.length > 0 ? result.components.join(', ') : 'none'}`,
    `Direct dependent tests: ${result.dependent_tests.length}`
  ];
  for (const test of result.dependent_tests) lines.push(`  ${test}`);
  if (result.mappings.length > 0) {
    lines.push('Explicit mappings:');
    for (const mapping of result.mappings) lines.push(`  ${mapping.changed.join(', ')} -> ${mapping.include.join(', ')}`);
  }
  if (result.full_suite_triggers.length > 0) lines.push(`Full-suite triggers: ${result.full_suite_triggers.join(', ')}`);
  if (result.component_triggers.length > 0) lines.push(`Component triggers: ${result.component_triggers.join(', ')}`);
  lines.push(`Selected ${result.selection.selected_count} of ${result.selection.total_count} tests:`);
  for (const test of result.selection.tests) {
    lines.push(`  ${test.path} [${test.reasons.map((reason) => reason.rule).join(', ')}]`);
  }
  if (result.selection.fallbacks.length > 0) {
    lines.push('Fallbacks:');
    for (const fallback of result.selection.fallbacks) lines.push(`  ${fallback.rule}: ${fallback.detail}`);
  }
  return `${lines.join('\n')}\n`;
}

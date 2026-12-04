import {spawnSync} from 'node:child_process';

// Preserve the source runner's captured output, exit status, signal and error.
// Callers decide policy, redaction, prerequisite handling and retry behavior.
export function probe(command, args, {env = process.env, timeout = 0, shell = false} = {}) {
  return spawnSync(command, args, {encoding: 'utf8', env, timeout, shell, maxBuffer: 1024 * 1024 * 1024});
}

export function tapProblems(tap, titles) {
  const lines = tap.split(/\r?\n/);
  const problems = [];
  for (const title of titles) {
    const matches = lines.filter((line) => line.includes(title) && /^(ok|not ok) \d+ - /.test(line));
    if (matches.length !== 1) problems.push(`${title} (${matches.length} TAP entries)`);
    else if (matches[0].startsWith('not ok')) problems.push(`${title} (failed)`);
    else if (matches[0].includes('# SKIP')) problems.push(`${title} (skipped)`);
  }
  return problems;
}

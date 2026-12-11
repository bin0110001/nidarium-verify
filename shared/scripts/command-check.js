import {spawnSync} from 'node:child_process';
import fs from 'node:fs';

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

export function captureSuite(command, args, file, {env = process.env, timeout = 0, shell = false} = {}) {
  const fd = fs.openSync(file, 'wx');
  let result;
  try { result = spawnSync(command, args, {stdio: ['ignore', fd, fd], env, timeout, shell}); }
  finally { fs.closeSync(fd); }
  fs.writeFileSync(`${file}.exit`, `${result.status === null ? 'null' : result.status}\n${result.signal ?? ''}\n${result.error?.code ?? ''}\n`, {flag: 'wx'});
  return result;
}

// File-backed process logging; callers retain fixture lifecycle and error policy.
export function spawnLogged(command, args, file, {env = process.env, timeout = 0} = {}) {
  const fd = fs.openSync(file, 'a');
  const result = spawnSync(command, args, {stdio: ['ignore', fd, fd], env, timeout});
  fs.closeSync(fd);
  if (result.error) throw result.error;
  return result;
}

export function logTail(file) {
  return (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '').trim().split(/\r?\n/).slice(-5).join(' ');
}

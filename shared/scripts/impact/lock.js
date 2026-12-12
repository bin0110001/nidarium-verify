import fs from 'node:fs';
import path from 'node:path';
import {ImpactError} from './errors.js';
import {STATE_DIR} from './snapshot.js';

export const LOCK_FILE = 'run.lock';
// 6 matches EXIT.STALE in engine.js. A second run conflicts with the workspace.
const LOCKED_EXIT = 6;

export function lockPath(root) {
  return path.join(root, STATE_DIR, LOCK_FILE);
}

function readLock(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function holderAlive(info) {
  if (!info || !Number.isInteger(info.pid) || info.pid <= 0) return false;
  try {
    process.kill(info.pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function describe(info) {
  if (!info) return 'no readable content';
  const parts = [];
  if (Number.isInteger(info.pid)) parts.push(`pid ${info.pid}`);
  if (typeof info.started_at === 'string') parts.push(`started ${info.started_at}`);
  return parts.length > 0 ? parts.join(', ') : 'holder unknown';
}

// Doctor reports a stale lock and leaves it for the next run to reclaim. A
// lock whose process is alive is the one that stops a run with exit code 6.
export function inspectRunLock(root) {
  const file = lockPath(root);
  if (!fs.existsSync(file)) return null;
  const info = readLock(file);
  return {file, alive: holderAlive(info), holder: describe(info)};
}

// Two runs write the same evidence and snapshot. Hold one lock per workspace
// so the second run stops before it executes tests.
export function acquireRunLock(root) {
  const file = lockPath(root);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const content = `${JSON.stringify({pid: process.pid, started_at: new Date().toISOString()}, null, 2)}\n`;
  let reclaimed = false;
  for (;;) {
    try {
      fs.writeFileSync(file, content, {encoding: 'utf8', flag: 'wx'});
      return file;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const held = readLock(file);
      // A lock with no readable content or a dead process is left by a crash.
      // The check and the removal are two steps, so a run that starts in the
      // gap can lose its lock and overlap; atomic writes keep both files valid.
      if (!reclaimed && !holderAlive(held)) {
        reclaimed = true;
        fs.rmSync(file, {force: true});
        continue;
      }
      throw new ImpactError(`Another run holds the run lock (${describe(held)}); remove ${file} when no run is active`, LOCKED_EXIT);
    }
  }
}

export function releaseRunLock(file) {
  fs.rmSync(file, {force: true});
}

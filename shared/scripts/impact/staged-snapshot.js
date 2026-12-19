import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {indexBlob, indexEntries} from './git.js';
import {sha256Text} from './util.js';

const REGULAR_FILE = /^100(644|755)$/;

// Write staged index content into a disposable directory outside the repository.
// Unstaged edits, untracked files and local state are absent from the snapshot.
// `paths` limits which indexed files are written; the digest covers the full index.
export function withStagedSnapshot(root, callback, {paths = null} = {}) {
  const entries = indexEntries(root);
  const digest = sha256Text(entries.map((entry) => `${entry.mode} ${entry.sha} ${entry.path}`).join('\n'));
  const wanted = paths ? new Set(paths) : null;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'nidarium-verify-staged-'));
  try {
    for (const entry of entries) {
      if (wanted && !wanted.has(entry.path)) continue;
      if (!REGULAR_FILE.test(entry.mode)) continue;
      const target = path.join(temp, ...entry.path.split('/'));
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, indexBlob(root, entry.sha));
    }
    return callback({root: temp, digest});
  } finally {
    fs.rmSync(temp, {recursive: true, force: true});
  }
}

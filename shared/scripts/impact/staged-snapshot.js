import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {indexBlobs, indexEntries} from './git.js';
import {sha256Text} from './util.js';

const REGULAR_FILE = /^100(644|755)$/;

function digestOf(entries) {
  return sha256Text(entries.map((entry) => `${entry.mode} ${entry.sha} ${entry.path}`).join('\n'));
}

// Digest of the complete staged index, without reading blobs or writing files.
export function stagedDigest(root) {
  return digestOf(indexEntries(root));
}

// Write staged index content into a disposable directory outside the repository.
// Unstaged edits, untracked files and local state are absent from the snapshot.
// `paths` limits which indexed files are written; the digest covers the full index.
export function withStagedSnapshot(root, callback, {paths = null} = {}) {
  const entries = indexEntries(root);
  const digest = digestOf(entries);
  const wanted = paths ? new Set(paths) : null;
  const written = entries.filter((entry) => REGULAR_FILE.test(entry.mode) && (!wanted || wanted.has(entry.path)));
  const blobs = indexBlobs(root, written.map((entry) => entry.sha));
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'nidarium-verify-staged-'));
  try {
    for (const entry of written) {
      const target = path.join(temp, ...entry.path.split('/'));
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, blobs.get(entry.sha));
    }
    return callback({root: temp, digest, files: written.length, paths: written.map((entry) => entry.path)});
  } finally {
    fs.rmSync(temp, {recursive: true, force: true});
  }
}

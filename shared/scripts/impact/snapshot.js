import fs from 'node:fs';
import path from 'node:path';
import {GitError} from './errors.js';
import {headCommit, isAncestor} from './git.js';

export const STATE_DIR = '.nidarium-verify';
export const SNAPSHOT_FILE = 'snapshot.json';

export function snapshotPath(root) {
  return path.join(root, STATE_DIR, SNAPSHOT_FILE);
}

export function readSnapshot(root) {
  const file = snapshotPath(root);
  if (!fs.existsSync(file)) return null;
  try {
    const snapshot = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (snapshot.version !== 1 || typeof snapshot.head !== 'string' || typeof snapshot.content_digest !== 'string') {
      throw new GitError(`Invalid incremental snapshot at ${file}; remove it or run a working-tree scope`);
    }
    return {...snapshot, file};
  } catch (error) {
    if (error instanceof GitError) throw error;
    throw new GitError(`Cannot read incremental snapshot ${file}: ${error.message}`);
  }
}

export function assertSnapshotUsable(root, snapshot) {
  const head = headCommit(root);
  if (!isAncestor(root, snapshot.head, head)) {
    throw new GitError(`Incremental snapshot commit ${snapshot.head.slice(0, 12)} is not an ancestor of HEAD; run delivery scope with --base`);
  }
  return {head, snapshot};
}

export function writeSnapshot(root, {head, contentDigest, fileHashes, scope, configSha256}) {
  const file = snapshotPath(root);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const snapshot = {
    version: 1,
    head,
    content_digest: contentDigest,
    file_hashes: fileHashes ?? {},
    scope,
    config_sha256: configSha256,
    validated_at: new Date().toISOString()
  };
  fs.writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  return file;
}

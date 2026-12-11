import {UsageError} from './errors.js';
import path from 'node:path';
import {
  deliveryChanges,
  fileHash,
  headCommit,
  mergeChanges,
  rangeChanges,
  workingTreeChanges
} from './git.js';
import {assertSnapshotUsable, readSnapshot} from './snapshot.js';

function parseCommitRange(value) {
  const match = /^([^.\s][^]*?)\.\.([^.\s][^]*)$/.exec(value ?? '');
  if (!match) throw new UsageError('--commit needs a range in the form <from>..<to>');
  return {from: match[1], to: match[2]};
}

export function resolveScope({root, options = {}}) {
  const requested = ['base', 'commit', 'incremental', 'workingTree'].filter((key) => options[key]);
  if (requested.length > 1) throw new UsageError(`Choose one comparison scope, not ${requested.join(', ')}`);
  const head = headCommit(root);
  if (options.base) {
    const result = deliveryChanges(root, options.base);
    return {
      changes: result.changes,
      staged: result.staged,
      unstaged: result.unstaged,
      baseRevision: result.mergeBase,
      scope: {
        kind: 'delivery',
        delivery: true,
        incremental: false,
        head,
        base: result.base,
        merge_base: result.mergeBase
      },
      snapshot: null
    };
  }
  if (options.commit) {
    const {from, to} = parseCommitRange(options.commit);
    const result = rangeChanges(root, from, to);
    return {
      changes: result.changes,
      staged: [],
      unstaged: [],
      baseRevision: result.from,
      scope: {kind: 'commit-range', delivery: false, incremental: false, head: result.to, from: result.from, to: result.to},
      snapshot: null
    };
  }
  if (options.incremental) {
    const snapshot = readSnapshot(root);
    if (!snapshot) {
      throw new UsageError('No validated snapshot exists; run a successful verification first or use --working-tree');
    }
    assertSnapshotUsable(root, snapshot);
    const committed = rangeChanges(root, snapshot.head, 'HEAD');
    const worktree = workingTreeChanges(root);
    const snapshotHashes = snapshot.file_hashes ?? null;
    const unvalidatedWorktree = snapshotHashes
      ? worktree.changes.filter((change) => {
        const previous = snapshotHashes[change.path];
        return previous === undefined || previous !== fileHash(path.join(root, change.path));
      })
      : worktree.changes;
    return {
      changes: mergeChanges(committed.changes, unvalidatedWorktree),
      staged: worktree.staged,
      unstaged: worktree.unstaged,
      baseRevision: snapshot.head,
      scope: {
        kind: 'incremental',
        delivery: false,
        incremental: true,
        head,
        snapshot_head: snapshot.head
      },
      snapshot
    };
  }
  const result = workingTreeChanges(root);
  return {
    changes: result.changes,
    staged: result.staged,
    unstaged: result.unstaged,
    baseRevision: head,
    scope: {kind: 'working-tree', delivery: false, incremental: false, head},
    snapshot: null
  };
}

import path from 'node:path';
import {UsageError} from './errors.js';
import {deliveryChanges, diffRanges, fileHash, headCommit, mergeChanges, rangeChanges, stagedChanges, workingTreeChanges} from './git.js';
import {assertSnapshotUsable, readSnapshot} from './snapshot.js';

export function resolveScope({root, options = {}}) {
  const requested = ['base', 'incremental', 'workingTree', 'staged'].filter((key) => options[key]);
  if (requested.length > 1) throw new UsageError(`Choose one comparison scope, not ${requested.join(', ')}`);
  const head = headCommit(root);
  if (options.staged) {
    return {
      changes: stagedChanges(root),
      baseRevision: head,
      scope: {kind: 'staged', delivery: false, incremental: false, head}
    };
  }
  if (options.base) {
    const result = deliveryChanges(root, options.base);
    return {
      changes: result.changes,
      baseRevision: result.mergeBase,
      scope: {
        kind: 'delivery',
        delivery: true,
        incremental: false,
        head,
        base: result.base,
        merge_base: result.mergeBase
      }
    };
  }
  if (options.incremental) {
    const snapshot = readSnapshot(root);
    if (!snapshot) {
      throw new UsageError('No validated snapshot exists; run a successful verification first or use --working-tree');
    }
    assertSnapshotUsable(root, snapshot);
    const hashes = snapshot.file_hashes ?? {};
    const unvalidatedWorktree = workingTreeChanges(root).filter((change) => {
      const previous = hashes[change.path];
      return previous === undefined || previous !== fileHash(path.join(root, change.path));
    });
    const ranges = diffRanges(root, [snapshot.head]);
    const changes = mergeChanges(rangeChanges(root, snapshot.head, 'HEAD'), unvalidatedWorktree).map((change) => {
      const {ranges: _committed, ...rest} = change;
      // A file that was already modified at snapshot time has no stored
      // content to diff against, so its ranges are omitted.
      if (Object.hasOwn(hashes, change.path)) return rest;
      const list = ranges.get(change.path);
      return list && list.length > 0 ? {...rest, ranges: list} : rest;
    });
    return {
      changes,
      baseRevision: snapshot.head,
      scope: {
        kind: 'incremental',
        delivery: false,
        incremental: true,
        head,
        snapshot_head: snapshot.head
      }
    };
  }
  return {
    changes: workingTreeChanges(root),
    baseRevision: head,
    scope: {kind: 'working-tree', delivery: false, incremental: false, head}
  };
}

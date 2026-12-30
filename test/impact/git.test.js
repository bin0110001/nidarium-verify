import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  contentDigest,
  deliveryChanges,
  headCommit,
  isAncestor,
  rangeChanges,
  stagedChanges,
  workingTreeChanges
} from '../../shared/scripts/impact/git.js';
import {resolveScope} from '../../shared/scripts/impact/scopes.js';
import {makeRepo} from './helpers.js';

test('Working-tree scope includes staged, unstaged and untracked files', (t) => {
  const repo = makeRepo(t, {'src/a.js': 'a\n', 'src/b.js': 'b\n'});
  repo.write({'src/a.js': 'staged\n'});
  repo.git('add', 'src/a.js');
  repo.write({'src/b.js': 'unstaged\n', 'src/new.js': 'new\n'});
  const changes = workingTreeChanges(repo.root);
  assert.deepEqual(changes.map((change) => change.path).sort(), ['src/a.js', 'src/b.js', 'src/new.js']);
  assert.equal(changes.find((change) => change.path === 'src/new.js').status, 'A');
});

test('Staged scope reads only the Git index and never changes the worktree', (t) => {
  const repo = makeRepo(t, {
    'src/a.js': 'line 1\nline 2\nline 3\nline 4\nline 5\n',
    'src/b.js': 'b\n',
    'src/c.js': 'c\n',
    'src/old.js': 'export const old = 1;\n'.repeat(40)
  });
  repo.write({'src/a.js': 'line 1\nline 2 staged\nline 3\nline 4\nline 5\n'});
  repo.git('add', 'src/a.js');
  repo.write({'src/a.js': 'line 1\nline 2 staged\nline 3\nline 4\nline 5 unstaged\n'});
  repo.write({
    'src/b.js': 'unstaged\n',
    'src/new.js': 'new one\nnew two\n',
    'src/untracked.js': 'untracked\n'
  });
  repo.git('add', 'src/new.js');
  repo.git('rm', '-q', 'src/c.js');
  repo.git('mv', 'src/old.js', 'src/renamed.js');

  const before = fs.readFileSync(path.join(repo.root, 'src/a.js'), 'utf8');
  const changes = stagedChanges(repo.root);
  assert.ok(!changes.some((change) => change.path === 'src/b.js'));
  assert.ok(!changes.some((change) => change.path === 'src/untracked.js'));

  const modified = changes.find((change) => change.path === 'src/a.js');
  assert.equal(modified.status, 'M');
  assert.deepEqual(modified.ranges, [{start: 2, end: 2}]);

  const added = changes.find((change) => change.path === 'src/new.js');
  assert.equal(added.status, 'A');
  assert.deepEqual(added.ranges, [{start: 1, end: 2}]);

  const deleted = changes.find((change) => change.path === 'src/c.js');
  assert.equal(deleted.status, 'D');
  assert.ok(!('ranges' in deleted));

  const renamed = changes.find((change) => change.path === 'src/renamed.js');
  assert.equal(renamed.status, 'R');
  assert.equal(renamed.oldPath, 'src/old.js');
  assert.ok(!('ranges' in renamed));
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/a.js'), 'utf8'), before);
});

test('Commit range and delivery merge-base scopes detect multiple commits', (t) => {
  const repo = makeRepo(t, {'src/a.js': 'a\n'});
  repo.git('checkout', '-qb', 'feature');
  repo.write({'src/a.js': 'b\n'});
  repo.commit('second');
  repo.write({'src/b.js': 'c\n'});
  repo.commit('third');
  const range = rangeChanges(repo.root, 'HEAD~2', 'HEAD');
  assert.deepEqual(range.map((change) => change.path).sort(), ['src/a.js', 'src/b.js']);
  const delivery = deliveryChanges(repo.root, 'main');
  assert.deepEqual(delivery.changes.map((change) => change.path).sort(), ['src/a.js', 'src/b.js']);
  assert.notEqual(delivery.mergeBase, headCommit(repo.root));
});

test('Renames and deletions are detected and old paths are preserved', (t) => {
  const repo = makeRepo(t, {'src/a.js': 'export const a = 1;\n'.repeat(40), 'src/b.js': 'b\n'});
  repo.git('mv', 'src/a.js', 'src/renamed.js');
  let changes = workingTreeChanges(repo.root);
  const rename = changes.find((change) => change.path === 'src/renamed.js');
  assert.equal(rename.status, 'R');
  assert.equal(rename.oldPath, 'src/a.js');
  repo.commit('rename');
  repo.git('rm', '-q', 'src/b.js');
  changes = workingTreeChanges(repo.root);
  assert.equal(changes.find((change) => change.path === 'src/b.js').status, 'D');
});

test('Content digest binds to file content, not timestamps, and ignores state files', (t) => {
  const repo = makeRepo(t, {'src/a.js': 'a\n'});
  const first = contentDigest(repo.root);
  fs.mkdirSync(path.join(repo.root, '.nidarium-verify'), {recursive: true});
  fs.writeFileSync(path.join(repo.root, '.nidarium-verify', 'evidence.json'), '{}');
  const withState = contentDigest(repo.root);
  assert.equal(first.digest, withState.digest);
  fs.writeFileSync(path.join(repo.root, 'src', 'a.js'), 'changed\n');
  assert.notEqual(contentDigest(repo.root).digest, first.digest);
});

test('Changed line ranges come from Git diffs and merge adjacent lines', (t) => {
  const repo = makeRepo(t, {
    'src/a.js': 'line 1\nline 2\nline 3\nline 4\nline 5\nline 6\n',
    'src/b.js': 'one\ntwo\nthree\n'
  });
  repo.write({
    'src/a.js': 'line 1\nline 2 changed\nline 3\nline 4\nline 5\nline 6\nline 7\n'
  });
  repo.write({'src/b.js': 'one\nthree\n'});
  repo.remove('src/b.js');
  repo.write({'src/new.js': 'new one\nnew two\n'});
  repo.git('add', 'src/new.js');
  repo.write({'src/untracked.js': 'untracked\n'});
  let changes = workingTreeChanges(repo.root);
  assert.deepEqual(changes.find((change) => change.path === 'src/a.js').ranges, [{start: 2, end: 2}, {start: 7, end: 7}]);
  assert.deepEqual(changes.find((change) => change.path === 'src/new.js').ranges, [{start: 1, end: 2}]);
  assert.ok(!('ranges' in changes.find((change) => change.path === 'src/untracked.js')));
  assert.ok(!('ranges' in changes.find((change) => change.path === 'src/b.js')));

  repo.git('reset', '-q', '--hard');
  repo.remove('src/untracked.js');
  repo.write({'src/b.js': 'one\nthree\n'});
  changes = workingTreeChanges(repo.root);
  assert.ok(!('ranges' in changes.find((change) => change.path === 'src/b.js')), 'a deletion-only change has no new-file range');
});

test('Delivery scope carries accurate line ranges across commits and the working tree', (t) => {
  const repo = makeRepo(t, {'src/a.js': 'line 1\nline 2\nline 3\nline 4\nline 5\n'});
  repo.git('checkout', '-qb', 'feature');
  repo.write({'src/a.js': 'line 1\nline 2\nline 3 changed\nline 4\nline 5\n'});
  repo.commit('feature');
  repo.write({'src/a.js': 'line 1\nline 2\nline 3 changed\nline 4\nline 5 changed\n'});
  const delivery = deliveryChanges(repo.root, 'main');
  assert.deepEqual(delivery.changes.find((change) => change.path === 'src/a.js').ranges, [{start: 3, end: 3}, {start: 5, end: 5}]);
});

test('Missing history and unusable snapshots fail explicitly', (t) => {
  const repo = makeRepo(t);
  assert.throws(() => headCommit(repo.root), /no commit history/);
  repo.write({'src/a.js': 'a\n'});
  repo.commit('initial');
  assert.throws(() => resolveScope({root: repo.root, options: {incremental: true}}), /No validated snapshot/);
  const head = headCommit(repo.root);
  assert.ok(isAncestor(repo.root, head));
});

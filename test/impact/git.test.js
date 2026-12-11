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
  workingTreeChanges
} from '../../src/impact/git.js';
import {resolveScope} from '../../src/impact/scopes.js';
import {makeRepo} from './helpers.js';

test('Working-tree scope includes staged, unstaged and untracked files', (t) => {
  const repo = makeRepo(t, {'src/a.js': 'a\n', 'src/b.js': 'b\n'});
  repo.write({'src/a.js': 'staged\n'});
  repo.git('add', 'src/a.js');
  repo.write({'src/b.js': 'unstaged\n', 'src/new.js': 'new\n'});
  const result = workingTreeChanges(repo.root);
  const paths = result.changes.map((change) => change.path).sort();
  assert.deepEqual(paths, ['src/a.js', 'src/b.js', 'src/new.js']);
  assert.equal(result.changes.find((change) => change.path === 'src/new.js').status, 'A');
  assert.equal(result.staged.length, 1);
  assert.equal(result.unstaged.length, 1);
});

test('Commit range and delivery merge-base scopes detect multiple commits', (t) => {
  const repo = makeRepo(t, {'src/a.js': 'a\n'});
  repo.git('checkout', '-qb', 'feature');
  repo.write({'src/a.js': 'b\n'});
  repo.commit('second');
  repo.write({'src/b.js': 'c\n'});
  repo.commit('third');
  const range = rangeChanges(repo.root, 'HEAD~2', 'HEAD');
  assert.deepEqual(range.changes.map((change) => change.path).sort(), ['src/a.js', 'src/b.js']);
  const delivery = deliveryChanges(repo.root, 'main');
  assert.deepEqual(delivery.changes.map((change) => change.path).sort(), ['src/a.js', 'src/b.js']);
  assert.notEqual(delivery.mergeBase, headCommit(repo.root));
});

test('Renames and deletions are detected and old paths are preserved', (t) => {
  const repo = makeRepo(t, {'src/a.js': 'export const a = 1;\n'.repeat(40), 'src/b.js': 'b\n'});
  repo.git('mv', 'src/a.js', 'src/renamed.js');
  let changes = workingTreeChanges(repo.root).changes;
  const rename = changes.find((change) => change.path === 'src/renamed.js');
  assert.equal(rename.status, 'R');
  assert.equal(rename.oldPath, 'src/a.js');
  repo.commit('rename');
  repo.git('rm', '-q', 'src/b.js');
  changes = workingTreeChanges(repo.root).changes;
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

test('Missing history and unusable snapshots fail explicitly', (t) => {
  const repo = makeRepo(t);
  assert.throws(() => headCommit(repo.root), /no commit history/);
  repo.write({'src/a.js': 'a\n'});
  repo.commit('initial');
  assert.throws(() => resolveScope({root: repo.root, options: {incremental: true}}), /No validated snapshot/);
  const head = headCommit(repo.root);
  assert.ok(isAncestor(repo.root, head));
});

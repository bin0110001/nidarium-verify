import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {makeRepo} from './helpers.js';
import {withStagedSnapshot} from '../../shared/scripts/impact/staged-snapshot.js';

test('Staged snapshot contains only indexed content and has a stable digest', (t) => {
  const repo = makeRepo(t, {
    'src/a.js': 'export const value = 1;\n',
    'src/b.js': 'export const other = 1;\n',
    '.nidarium-verify/state.json': '{}\n'
  });
  repo.write({'src/a.js': 'export const value = 2;\n'});
  repo.git('add', 'src/a.js');
  repo.write({
    'src/a.js': 'export const value = 3;\n',
    'src/b.js': 'export const other = 2;\n',
    'src/new.js': 'export const untracked = 1;\n',
    '.nidarium-verify/state.json': '{"changed":true}\n'
  });
  const before = fs.readFileSync(path.join(repo.root, 'src/a.js'), 'utf8');
  let snapshotRoot = null;
  const digest = withStagedSnapshot(repo.root, (current) => {
    snapshotRoot = current.root;
    assert.notEqual(current.root, repo.root);
    assert.equal(current.files, 2, 'only regular indexed files are written');
    assert.deepEqual(current.paths, ['src/a.js', 'src/b.js']);
    assert.equal(fs.readFileSync(path.join(current.root, 'src/a.js'), 'utf8'), 'export const value = 2;\n');
    assert.equal(fs.readFileSync(path.join(current.root, 'src/b.js'), 'utf8'), 'export const other = 1;\n');
    assert.ok(!fs.existsSync(path.join(current.root, 'src/new.js')));
    assert.ok(!fs.existsSync(path.join(current.root, '.nidarium-verify')));
    return current.digest;
  });
  assert.ok(!fs.existsSync(snapshotRoot), 'the snapshot directory is removed after use');
  assert.match(digest, /^sha256:/);
  assert.equal(withStagedSnapshot(repo.root, (current) => current.digest), digest);
  withStagedSnapshot(repo.root, (current) => {
    assert.equal(current.files, 1);
    assert.equal(fs.readFileSync(path.join(current.root, 'src/a.js'), 'utf8'), 'export const value = 2;\n');
    assert.ok(!fs.existsSync(path.join(current.root, 'src/b.js')), 'unlisted files are not written');
  }, {paths: ['src/a.js']});
  assert.equal(fs.readFileSync(path.join(repo.root, 'src/a.js'), 'utf8'), before);
  repo.write({'src/a.js': 'export const value = 4;\n'});
  repo.git('add', 'src/a.js');
  assert.notEqual(withStagedSnapshot(repo.root, (current) => current.digest), digest);
});

test('Staged snapshot rejects an index with unresolved conflicts', (t) => {
  const repo = makeRepo(t, {'src/a.js': 'export const value = 1;\n'});
  const blob = (content) => execFileSync('git', ['hash-object', '-w', '--stdin'], {
    cwd: repo.root,
    input: content,
    encoding: 'utf8'
  }).trim();
  repo.git('update-index', '--force-remove', 'src/a.js');
  execFileSync('git', ['update-index', '--index-info'], {
    cwd: repo.root,
    input: [
      `100644 ${blob('stage one\n')} 1\tsrc/a.js`,
      `100644 ${blob('stage two\n')} 2\tsrc/a.js`,
      `100644 ${blob('stage three\n')} 3\tsrc/a.js`
    ].join('\n') + '\n',
    encoding: 'utf8'
  });
  assert.throws(
    () => withStagedSnapshot(repo.root, () => {}),
    /unresolved conflicts for src\/a\.js/
  );
});

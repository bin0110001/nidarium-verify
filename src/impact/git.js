import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {GitError} from './errors.js';
import {normalizeRelative, sha256} from './util.js';

const GIT_MAX_BUFFER = 256 * 1024 * 1024;

function runGit(root, args, options = {}) {
  try {
    return execFileSync('git', ['-C', root, ...args], {
      encoding: options.buffer ? 'buffer' : 'utf8',
      maxBuffer: options.maxBuffer ?? GIT_MAX_BUFFER,
      stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch (error) {
    const detail = String(error.stderr || error.message || '').trim();
    throw new GitError(`Git command failed (git ${args.join(' ')}): ${detail}`);
  }
}

function tryGit(root, args, options = {}) {
  try {
    return runGit(root, args, options);
  } catch {
    return null;
  }
}

export function repositoryRoot(root) {
  const output = tryGit(root, ['rev-parse', '--show-toplevel']);
  if (!output) throw new GitError(`${root} is not a Git work tree`);
  return path.resolve(output.trim());
}

export function assertRepositoryRoot(root) {
  const top = repositoryRoot(root);
  const same = process.platform === 'win32'
    ? top.toLowerCase() === path.resolve(root).toLowerCase()
    : top === path.resolve(root);
  if (!same) throw new GitError(`The impact root must be the repository root (${top}), not ${path.resolve(root)}`);
  return top;
}

export function headCommit(root) {
  const output = tryGit(root, ['rev-parse', '--verify', 'HEAD']);
  if (!output) throw new GitError('The repository has no commit history; impact analysis needs at least one commit');
  return output.trim();
}

export function resolveRef(root, ref) {
  const output = tryGit(root, ['rev-parse', '--verify', `${ref}^{commit}`]);
  if (!output) throw new GitError(`Cannot resolve Git reference "${ref}"`);
  return output.trim();
}

export function isAncestor(root, ancestor, descendant = 'HEAD') {
  return tryGit(root, ['merge-base', '--is-ancestor', ancestor, descendant]) !== null;
}

export function mergeBase(root, ref, head = 'HEAD') {
  const output = tryGit(root, ['merge-base', ref, head]);
  if (!output) throw new GitError(`Cannot find a merge base between "${ref}" and ${head}; the history is insufficient for delivery scope`);
  return output.trim();
}

function parseNameStatus(output) {
  const fields = String(output).split('\0').filter((field) => field !== '');
  const changes = [];
  for (let index = 0; index < fields.length;) {
    const rawStatus = fields[index++];
    const status = rawStatus[0];
    if (!status) continue;
    if (status === 'R' || status === 'C') {
      const oldPath = normalizeRelative(fields[index++]);
      const file = normalizeRelative(fields[index++]);
      changes.push({status: status === 'C' ? 'A' : 'R', path: file, oldPath, score: rawStatus.slice(1) || null});
    } else {
      changes.push({status, path: normalizeRelative(fields[index++])});
    }
  }
  return changes;
}

function diffNameStatus(root, from, to = null) {
  const args = ['diff', '--name-status', '-M', '-z', from];
  if (to) args.push(to);
  args.push('--');
  return parseNameStatus(runGit(root, args));
}

function diffUnstaged(root) {
  return parseNameStatus(runGit(root, ['diff', '--name-status', '-M', '-z', '--']));
}

function isStatePath(file) {
  return normalizeRelative(file).startsWith('.nidarium-verify/');
}

function untracked(root) {
  return String(runGit(root, ['ls-files', '--others', '--exclude-standard', '-z']))
    .split('\0')
    .filter(Boolean)
    .map((file) => normalizeRelative(file))
    .filter((file) => !isStatePath(file))
    .map((file) => ({status: 'A', path: file}));
}

export function mergeChanges(...lists) {
  const byPath = new Map();
  for (const list of lists) {
    for (const change of list) {
      const previous = byPath.get(change.path);
      byPath.set(change.path, previous?.oldPath && change.status === 'M' ? {...change, oldPath: previous.oldPath} : change);
    }
  }
  return [...byPath.values()].sort((left, right) => left.path.localeCompare(right.path, 'en'));
}

export function workingTreeChanges(root) {
  headCommit(root);
  const staged = diffNameStatus(root, '--cached');
  const unstaged = diffUnstaged(root);
  return {
    changes: mergeChanges(staged, unstaged, untracked(root)).filter((change) => !isStatePath(change.path)),
    staged: staged.filter((change) => !isStatePath(change.path)),
    unstaged: unstaged.filter((change) => !isStatePath(change.path))
  };
}

export function rangeChanges(root, from, to) {
  const fromCommit = resolveRef(root, from);
  const toCommit = resolveRef(root, to);
  return {
    changes: mergeChanges(diffNameStatus(root, fromCommit, toCommit)),
    from: fromCommit,
    to: toCommit
  };
}

export function deliveryChanges(root, base) {
  const head = headCommit(root);
  const baseCommit = resolveRef(root, base);
  const merge = mergeBase(root, baseCommit, head);
  const committed = diffNameStatus(root, merge, head);
  const worktree = workingTreeChanges(root);
  return {
    changes: mergeChanges(committed, worktree.changes),
    base: baseCommit,
    mergeBase: merge,
    head,
    staged: worktree.staged,
    unstaged: worktree.unstaged
  };
}

export function fileHash(file) {
  try {
    return `sha256:${sha256(fs.readFileSync(file))}`;
  } catch {
    return 'deleted';
  }
}

// Bind evidence to exact content, not to a timestamp or process exit.
export function contentDigest(root) {
  const head = headCommit(root);
  const tree = runGit(root, ['rev-parse', 'HEAD^{tree}']).trim();
  const changed = String(runGit(root, ['diff', '--name-only', '-z', 'HEAD', '--']))
    .split('\0')
    .filter(Boolean)
    .map(normalizeRelative);
  const others = String(runGit(root, ['ls-files', '--others', '--exclude-standard', '-z']))
    .split('\0')
    .filter(Boolean)
    .map(normalizeRelative)
    .filter((file) => !isStatePath(file));
  const files = [...new Set([...changed, ...others])].sort((left, right) => left.localeCompare(right, 'en'));
  const fileHashes = Object.fromEntries(files.map((file) => [file, fileHash(path.join(root, file))]));
  const lines = [`head ${head}`, `tree ${tree}`, ...files.map((file) => `${file} ${fileHashes[file]}`)];
  return {digest: `sha256:${sha256(lines.join('\n'))}`, head, files, file_hashes: fileHashes};
}

export function listFilesAt(root, revision) {
  return String(runGit(root, ['ls-tree', '-r', '--name-only', '-z', revision]))
    .split('\0')
    .filter(Boolean)
    .map(normalizeRelative);
}

export function readFileAt(root, revision, file) {
  try {
    return runGit(root, ['show', `${revision}:${file}`], {buffer: true, maxBuffer: 32 * 1024 * 1024});
  } catch {
    return null;
  }
}

export function gitVersion(root) {
  try {
    return runGit(root, ['--version']).trim();
  } catch {
    return null;
  }
}

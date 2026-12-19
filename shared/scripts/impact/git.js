import {execFileSync, spawnSync} from 'node:child_process';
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

function unquotePath(value) {
  if (!value.startsWith('"') || !value.endsWith('"')) return value;
  const bytes = [];
  for (let index = 1; index < value.length - 1; index += 1) {
    let character = value[index];
    if (character !== '\\') {
      bytes.push(...Buffer.from(character, 'utf8'));
      continue;
    }
    character = value[++index];
    if (/[0-7]/.test(character)) {
      let octal = character;
      while (octal.length < 3 && /[0-7]/.test(value[index + 1] ?? '')) octal += value[++index];
      bytes.push(parseInt(octal, 8));
    } else {
      const escapes = {n: 10, t: 9, r: 13, '"': 34, '\\': 92};
      bytes.push(escapes[character] ?? character.charCodeAt(0));
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

function mergeRanges(list) {
  const sorted = [...list].sort((left, right) => left.start - right.start || left.end - right.end);
  const merged = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end + 1) last.end = Math.max(last.end, range.end);
    else merged.push({...range});
  }
  return merged;
}

function parseDiffRanges(output) {
  const ranges = new Map();
  let current = null;
  let inHunk = false;
  for (const raw of String(output).split(/\r?\n/)) {
    if (raw.startsWith('diff --git ')) {
      current = null;
      inHunk = false;
      continue;
    }
    if (!inHunk && raw.startsWith('+++ ')) {
      let target = raw.slice(4);
      target = target.startsWith('"') ? unquotePath(target) : target.replace(/\t$/, '');
      current = target.startsWith('b/') ? normalizeRelative(target.slice(2)) : null;
      continue;
    }
    if (!raw.startsWith('@@ ')) continue;
    inHunk = true;
    if (!current) continue;
    const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(raw);
    if (!match) continue;
    const start = Number(match[1]);
    const length = match[2] === undefined ? 1 : Number(match[2]);
    if (length === 0) continue;
    if (!ranges.has(current)) ranges.set(current, []);
    ranges.get(current).push({start, end: start + length - 1});
  }
  for (const [file, list] of ranges) ranges.set(file, mergeRanges(list));
  return ranges;
}

// Line ranges in the new version of each changed file, from a Git diff.
export function diffRanges(root, revisions) {
  const output = runGit(root, ['-c', 'core.quotePath=false', 'diff', '--unified=0', '--no-color', '--no-ext-diff', '--no-textconv', '-M', ...revisions, '--']);
  return parseDiffRanges(output);
}

function withRanges(changes, ranges) {
  return changes.map((change) => {
    const {ranges: _previous, ...rest} = change;
    const list = ranges.get(change.path);
    return list && list.length > 0 ? {...rest, ranges: list} : rest;
  });
}

function isStatePath(file) {
  return normalizeRelative(file).startsWith('.nidarium-verify/');
}

// Index entries at stage 0. A conflicted path fails explicitly.
export function indexEntries(root) {
  const entries = [];
  for (const record of String(runGit(root, ['ls-files', '--stage', '-z'])).split('\0')) {
    if (!record) continue;
    const tab = record.indexOf('\t');
    if (tab < 0) continue;
    const [mode, sha, stage] = record.slice(0, tab).split(' ');
    const file = normalizeRelative(record.slice(tab + 1));
    if (Number(stage) !== 0) {
      throw new GitError(`The Git index has unresolved conflicts for ${file}; resolve them before staged validation`);
    }
    if (!isStatePath(file)) entries.push({path: file, mode, sha});
  }
  return entries;
}

// Read several index blobs in one Git process, keyed by object id.
export function indexBlobs(root, shas) {
  const unique = [...new Set(shas)];
  if (unique.length === 0) return new Map();
  const result = spawnSync('git', ['-C', root, 'cat-file', '--batch'], {
    input: `${unique.join('\n')}\n`,
    maxBuffer: GIT_MAX_BUFFER,
    stdio: ['pipe', 'pipe', 'pipe']
  });
  if (result.error || result.status !== 0) {
    const detail = String(result.error?.message || result.stderr?.toString() || '').trim();
    throw new GitError(`Git command failed (git cat-file --batch): ${detail}`);
  }
  const output = result.stdout;
  const blobs = new Map();
  let offset = 0;
  for (const sha of unique) {
    const newline = output.indexOf(10, offset);
    if (newline < 0) throw new GitError('Git cat-file --batch output ended early');
    const header = output.subarray(offset, newline).toString('utf8');
    const [objectSha, type, sizeText] = header.split(' ');
    const size = Number(sizeText);
    if (objectSha !== sha || type !== 'blob' || !Number.isSafeInteger(size) || size < 0) {
      throw new GitError(`Unexpected Git cat-file --batch header for ${sha}: ${header}`);
    }
    const start = newline + 1;
    blobs.set(sha, output.subarray(start, start + size));
    offset = start + size + 1;
  }
  return blobs;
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
  const changes = mergeChanges(diffNameStatus(root, '--cached'), diffUnstaged(root), untracked(root))
    .filter((change) => !isStatePath(change.path));
  return withRanges(changes, diffRanges(root, ['HEAD']));
}

export function stagedChanges(root) {
  headCommit(root);
  const changes = mergeChanges(diffNameStatus(root, '--cached')).filter((change) => !isStatePath(change.path));
  return withRanges(changes, diffRanges(root, ['--cached', 'HEAD']));
}

export function rangeChanges(root, from, to) {
  const fromRevision = resolveRef(root, from);
  const toRevision = resolveRef(root, to);
  return withRanges(
    mergeChanges(diffNameStatus(root, fromRevision, toRevision)),
    diffRanges(root, [fromRevision, toRevision])
  );
}

export function deliveryChanges(root, base) {
  const head = headCommit(root);
  const baseCommit = resolveRef(root, base);
  const merge = mergeBase(root, baseCommit, head);
  const changes = mergeChanges(diffNameStatus(root, merge, head), workingTreeChanges(root));
  return {
    changes: withRanges(changes, diffRanges(root, [merge])),
    base: baseCommit,
    mergeBase: merge,
    head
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

export function gitPath(root, name) {
  return path.resolve(root, runGit(root, ['rev-parse', '--git-path', name]).trim());
}

export function gitConfig(root, key) {
  const output = tryGit(root, ['config', '--get', key]);
  return output === null ? null : output.trim();
}

export function gitVersion(root) {
  try {
    return runGit(root, ['--version']).trim();
  } catch {
    return null;
  }
}

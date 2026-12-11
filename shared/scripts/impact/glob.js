import {toPosix} from './util.js';

// Deterministic glob matching for project configuration. Supports **, * and ?.
// A pattern without a slash is matched against the full repository-relative path.
export function globToRegExp(pattern) {
  let source = toPosix(pattern).replace(/^\.\//, '');
  if (source.endsWith('/')) source += '**';
  let result = '^';
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === '*') {
      if (source[index + 1] === '*') {
        index += 1;
        if (source[index + 1] === '/') {
          index += 1;
          result += '(?:.*/)?';
        } else {
          result += '.*';
        }
      } else {
        result += '[^/]*';
      }
    } else if (character === '?') {
      result += '[^/]';
    } else if ('\\^$+?.()|{}[]'.includes(character)) {
      result += `\\${character}`;
    } else {
      result += character;
    }
  }
  return new RegExp(`${result}$`);
}

export function matchesGlob(file, pattern) {
  return globToRegExp(pattern).test(toPosix(file));
}

export function matchesAny(file, patterns) {
  return patterns.some((pattern) => matchesGlob(file, pattern));
}

// Return the non-wildcard directory prefix of a glob. It is used only to infer
// fixture and baseline scope; it never decides that a change is safe.
export function globPrefix(pattern) {
  const parts = toPosix(pattern).split('/');
  const fixed = [];
  for (const part of parts) {
    if (/[*?]/.test(part)) break;
    fixed.push(part);
  }
  return fixed.join('/');
}

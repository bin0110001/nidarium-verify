import path from 'node:path';

export function isRustFile(file) {
  return path.extname(file).toLowerCase() === '.rs';
}

// Replace comments and string literals with spaces so a name inside a message
// is not read as a module path. This is a lexical scan, not a full parser.
function stripRust(text) {
  let result = '';
  let index = 0;
  while (index < text.length) {
    const character = text[index];
    const next = text[index + 1];
    if (character === '/' && next === '/') {
      while (index < text.length && text[index] !== '\n') {
        result += ' ';
        index += 1;
      }
      continue;
    }
    if (character === '/' && next === '*') {
      let depth = 0;
      while (index < text.length) {
        if (text[index] === '/' && text[index + 1] === '*') {
          depth += 1;
          result += '  ';
          index += 2;
          continue;
        }
        if (text[index] === '*' && text[index + 1] === '/') {
          depth -= 1;
          result += '  ';
          index += 2;
          if (depth === 0) break;
          continue;
        }
        result += text[index] === '\n' ? '\n' : ' ';
        index += 1;
      }
      continue;
    }
    if (character === 'r' && (next === '"' || next === '#')) {
      let hashes = 0;
      let cursor = index + 1;
      while (text[cursor] === '#') {
        hashes += 1;
        cursor += 1;
      }
      if (text[cursor] === '"') {
        result += ' ';
        cursor += 1;
        const close = `"${'#'.repeat(hashes)}`;
        while (cursor < text.length) {
          if (text.startsWith(close, cursor)) {
            cursor += close.length;
            break;
          }
          result += text[cursor] === '\n' ? '\n' : ' ';
          cursor += 1;
        }
        index = cursor;
        continue;
      }
    }
    if (character === '"') {
      result += ' ';
      index += 1;
      while (index < text.length) {
        if (text[index] === '\\') {
          result += '  ';
          index += 2;
          continue;
        }
        if (text[index] === '"') {
          result += ' ';
          index += 1;
          break;
        }
        result += text[index] === '\n' ? '\n' : ' ';
        index += 1;
      }
      continue;
    }
    // A lifetime such as 'a is not a char literal. Only skip a real char.
    if (character === "'") {
      const escaped = text[index + 1] === '\\' && text[index + 3] === "'";
      const simple = text[index + 2] === "'" && text[index + 1] !== '\\';
      if (escaped || simple) {
        result += ' '.repeat(escaped ? 4 : 3);
        index += escaped ? 4 : 3;
        continue;
      }
    }
    result += character;
    index += 1;
  }
  return result;
}

function splitTop(text) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const character of text) {
    if (character === '{' || character === '(' || character === '<') depth += 1;
    else if (character === '}' || character === ')' || character === '>') depth -= 1;
    if (character === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += character;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function expandUse(spec) {
  const value = spec.replace(/\s+as\s+[A-Za-z_]\w*/g, '').trim();
  const open = value.indexOf('{');
  if (open < 0) return [value];
  const close = value.lastIndexOf('}');
  const prefix = value.slice(0, open).replace(/::$/, '');
  const inner = value.slice(open + 1, close);
  const suffix = value.slice(close + 1).trim();
  const results = [];
  for (const part of splitTop(inner)) {
    for (const entry of expandUse(part)) {
      results.push(`${prefix ? `${prefix}::` : ''}${entry}${suffix}`);
    }
  }
  return results;
}

export function scanRust(text) {
  const source = stripRust(String(text));
  const mods = [];
  for (const match of source.matchAll(/^[ \t]*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)\s*;/gm)) {
    mods.push(match[1]);
  }
  const uses = [];
  for (const match of source.matchAll(/^[ \t]*(?:pub(?:\([^)]*\))?\s+)?use\s+([^;]+);/gm)) {
    for (const spec of expandUse(match[1])) {
      const segments = [];
      let supers = 0;
      for (const segment of spec.replace(/^::/, '').split('::').map((part) => part.trim())) {
        if (segment === 'super') {
          supers += 1;
          continue;
        }
        if (segment === 'self' || segment === '*') continue;
        if (/^[A-Za-z_]\w*$/.test(segment)) segments.push(segment);
      }
      if (segments.length > 0) uses.push({segments, supers});
    }
  }
  return {mods, uses};
}

function candidates(directory, segments) {
  const joined = segments.join('/');
  const prefix = directory ? `${directory}/` : '';
  return [`${prefix}${joined}.rs`, `${prefix}${joined}/mod.rs`, `${prefix}${joined}/lib.rs`];
}

function resolveModule(directories, segments, fileSet) {
  for (let length = segments.length; length >= 1; length -= 1) {
    for (const directory of directories) {
      for (const file of candidates(directory, segments.slice(0, length))) {
        if (fileSet.has(file)) return file;
      }
    }
  }
  return null;
}

function parent(directory, levels) {
  let current = directory;
  for (let index = 0; index < levels; index += 1) {
    current = path.posix.dirname(current === '.' ? '' : current);
  }
  return current === '.' ? '' : current;
}

// Resolve `mod` declarations and `use` paths to repository files. A crate name
// from Cargo.toml maps to its src directory; `crate::` and `super::` use the
// same roots. An unresolved path adds no edge, so the component fallback
// still selects its tests.
export function rustDependencies({entries, fileSet, roots = [], crates = []}) {
  const result = new Map(entries.map((entry) => [entry.file, new Set()]));
  const rootList = roots.filter(Boolean);
  for (const entry of entries) {
    const scanned = scanRust(entry.text);
    const dependencies = result.get(entry.file);
    const directory = path.posix.dirname(entry.file);
    const local = directory === '.' ? '' : directory;
    const localRoot = rootList
      .filter((root) => entry.file.startsWith(`${root}/`))
      .sort((left, right) => right.length - left.length)[0];
    const add = (target) => {
      if (target && target !== entry.file) dependencies.add(target);
    };
    for (const mod of scanned.mods) {
      add(resolveModule([local], [mod], fileSet));
    }
    for (const use of scanned.uses) {
      let segments = use.segments;
      let directories = [local, ...rootList];
      const crate = crates.find((entry_) => entry_.name === segments[0]);
      if (crate) {
        segments = segments.slice(1);
        directories = [crate.dir];
        if (segments.length === 0) {
          for (const file of [`${crate.dir}/lib.rs`, `${crate.dir}/main.rs`]) {
            if (fileSet.has(file)) add(file);
          }
          continue;
        }
      } else if (segments[0] === 'crate') {
        segments = segments.slice(1);
        directories = [localRoot ?? local];
      } else if (use.supers > 0) {
        directories = [parent(local, use.supers)];
      }
      add(resolveModule(directories, segments, fileSet));
    }
  }
  return result;
}

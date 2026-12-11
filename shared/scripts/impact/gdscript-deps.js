import path from 'node:path';

export function isGdscriptFile(file) {
  return path.extname(file).toLowerCase() === '.gd';
}

// Replace comments and string literals with spaces, but keep the path of a
// preload, load or extends call. This is a lexical scan, not a full parser.
export function scanGdscript(text) {
  const source = String(text);
  let code = '';
  const paths = [];
  const extendPaths = [];
  let index = 0;
  while (index < source.length) {
    const character = source[index];
    if (character === '#') {
      while (index < source.length && source[index] !== '\n') {
        code += ' ';
        index += 1;
      }
      continue;
    }
    if (character === '"' || character === "'") {
      const triple = source.startsWith(character.repeat(3), index);
      const quote = triple ? character.repeat(3) : character;
      const before = code;
      code += ' '.repeat(quote.length);
      index += quote.length;
      let value = '';
      while (index < source.length) {
        if (source.startsWith(quote, index)) {
          code += ' '.repeat(quote.length);
          index += quote.length;
          break;
        }
        if (source[index] === '\\') {
          value += source.slice(index, index + 2);
          code += '  ';
          index += 2;
          continue;
        }
        if (!triple && source[index] === '\n') break;
        value += source[index];
        code += source[index] === '\n' ? '\n' : ' ';
        index += 1;
      }
      if (/(?:^|[^\w])(?:preload|load)\s*\(\s*$/.test(before)) paths.push(value);
      else if (/(?:^|[^\w])extends\s*$/.test(before)) extendPaths.push(value);
      continue;
    }
    code += character;
    index += 1;
  }
  const classNames = new Set();
  for (const match of code.matchAll(/^[ \t]*class_name[ \t]+([A-Za-z_]\w*)/gm)) classNames.add(match[1]);
  const extended = new Set();
  for (const match of code.matchAll(/(?:^|[^\w])extends[ \t]+([A-Za-z_]\w*)/gm)) extended.add(match[1]);
  const referenced = new Set();
  for (const match of code.matchAll(/:\s*([A-Za-z_]\w*)/g)) referenced.add(match[1]);
  for (const match of code.matchAll(/->\s*([A-Za-z_]\w*)/g)) referenced.add(match[1]);
  for (const match of code.matchAll(/(?:^|[^\w.])([A-Za-z_]\w*)\s*\.\s*[A-Za-z_]\w*\s*\(/g)) referenced.add(match[1]);
  return {
    paths,
    extendPaths,
    classNames: [...classNames],
    extended: [...extended],
    referenced: [...referenced]
  };
}

function resolveGdPath(value, file, fileSet, roots) {
  const clean = String(value).replace(/\\/g, '/');
  if (!clean || clean.includes('\n') || clean.startsWith('user://')) return null;
  if (clean.startsWith('res://')) {
    const rest = path.posix.normalize(clean.slice(6));
    if (!rest || rest === '.' || rest.startsWith('..')) return null;
    for (const root of roots) {
      const candidate = root ? `${root}/${rest}` : rest;
      if (fileSet.has(candidate)) return candidate;
    }
    return null;
  }
  if (/^[A-Za-z][\w+.-]*:\/\//.test(clean)) return null;
  const candidate = path.posix.normalize(path.posix.join(path.posix.dirname(file), clean));
  if (candidate.startsWith('..')) return null;
  return fileSet.has(candidate) ? candidate : null;
}

// The project root that owns a file: the longest root that contains it. The
// empty root is the repository root. Null means no Godot project owns it.
function ownerOf(file, roots) {
  let owner = null;
  for (const root of roots) {
    if (root === '') {
      if (owner === null) owner = '';
      continue;
    }
    if (file.startsWith(`${root}/`) && (owner === null || root.length > owner.length)) owner = root;
  }
  return owner;
}

// Resolve preload(), load(), extends and class_name references to repository
// files. `res://` paths sit below the Godot project that owns the script, so
// two projects in one repository do not mix. A class name maps to the first
// file that declares it in the same project. An unresolved path adds no edge,
// so the component fallback still selects its tests.
export function gdscriptDependencies({entries, fileSet, roots = []}) {
  const rootList = roots.length > 0 ? roots : [''];
  const scans = entries.map((entry) => ({file: entry.file, scan: scanGdscript(entry.text)}));
  const key = (owner, name) => `${owner}\u0000${name}`;
  const classes = new Map();
  for (const {file, scan} of scans) {
    const owner = ownerOf(file, rootList);
    for (const name of scan.classNames) {
      const nameKey = key(owner, name);
      if (!classes.has(nameKey)) classes.set(nameKey, file);
    }
  }
  const result = new Map(scans.map(({file}) => [file, new Set()]));
  for (const {file, scan} of scans) {
    const dependencies = result.get(file);
    const add = (target) => {
      if (target && target !== file) dependencies.add(target);
    };
    const owner = ownerOf(file, rootList);
    const resRoots = owner === null ? [] : [owner];
    for (const value of [...scan.paths, ...scan.extendPaths]) {
      add(resolveGdPath(value, file, fileSet, resRoots));
    }
    for (const name of [...scan.extended, ...scan.referenced]) {
      if (classes.has(key(owner, name))) add(classes.get(key(owner, name)));
    }
  }
  return result;
}

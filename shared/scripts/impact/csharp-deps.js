import path from 'node:path';

const CSHARP_EXTENSION = '.cs';

export function isCSharpFile(file) {
  return path.extname(file).toLowerCase() === CSHARP_EXTENSION;
}

function stripLiterals(text) {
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
      result += '  ';
      index += 2;
      while (index < text.length && !(text[index] === '*' && text[index + 1] === '/')) {
        result += text[index] === '\n' ? '\n' : ' ';
        index += 1;
      }
      result += '  ';
      index += 2;
      continue;
    }
    const verbatim = character === '@' && next === '"';
    const interpolated = character === '$' && next === '"';
    const verbatimInterpolated = (character === '$' && next === '@' && text[index + 2] === '"') ||
      (character === '@' && next === '$' && text[index + 2] === '"');
    if (character === "'") {
      result += ' ';
      index += 1;
      while (index < text.length) {
        if (text[index] === '\\') {
          result += '  ';
          index += 2;
          continue;
        }
        if (text[index] === "'") {
          result += ' ';
          index += 1;
          break;
        }
        result += ' ';
        index += 1;
      }
      continue;
    }
    if (verbatim || interpolated || verbatimInterpolated || character === '"') {
      const isVerbatim = verbatim || verbatimInterpolated;
      result += ' ';
      index += verbatim ? 2 : interpolated ? 2 : verbatimInterpolated ? 3 : 1;
      while (index < text.length) {
        const current = text[index];
        if (isVerbatim && current === '"' && text[index + 1] === '"') {
          result += '  ';
          index += 2;
          continue;
        }
        if (!isVerbatim && current === '\\') {
          result += '  ';
          index += 2;
          continue;
        }
        if (current === '"') {
          result += ' ';
          index += 1;
          break;
        }
        result += current === '\n' ? '\n' : ' ';
        index += 1;
      }
      continue;
    }
    result += character;
    index += 1;
  }
  return result;
}

export function scanCSharp(text) {
  const source = stripLiterals(String(text));
  const fileScoped = /^[ \t]*namespace\s+([A-Za-z_][\w.]*)\s*;/m.exec(source);
  const block = /^[ \t]*namespace\s+([A-Za-z_][\w.]*)\s*\{/m.exec(source);
  const namespace = fileScoped ? fileScoped[1] : block ? block[1] : null;
  const usings = [];
  const staticUsings = [];
  const aliasTargets = [];
  for (const match of source.matchAll(/^[ \t]*(?:global\s+)?using\s+(?:(static)\s+)?([A-Za-z_][\w.]*)(?:\s*=\s*([A-Za-z_][\w.]*))?\s*;/gm)) {
    if (match[3]) aliasTargets.push(match[3]);
    else if (match[1]) staticUsings.push(match[2]);
    else usings.push(match[2]);
  }
  const types = [];
  for (const match of source.matchAll(/\b(?:class|interface|struct|enum|record(?:\s+(?:class|struct))?)\s+([A-Za-z_]\w*)/g)) {
    types.push(match[1]);
  }
  return {
    namespace,
    usings,
    staticUsings,
    aliasTargets,
    types,
    identifiers: new Set(source.match(/\b[A-Za-z_]\w*\b/g) ?? []),
    source
  };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function csharpDependencies(entries) {
  const scanned = entries.map(({file, text}) => ({file, ...scanCSharp(text)}));
  const byName = new Map();
  const byQualified = new Map();
  for (const entry of scanned) {
    for (const name of entry.types) {
      const qualified = entry.namespace ? `${entry.namespace}.${name}` : name;
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push({file: entry.file, namespace: entry.namespace, name, qualified});
      if (!byQualified.has(qualified)) byQualified.set(qualified, new Set());
      byQualified.get(qualified).add(entry.file);
    }
  }
  const result = new Map(scanned.map((entry) => [entry.file, new Set()]));
  for (const entry of scanned) {
    const dependencies = result.get(entry.file);
    const add = (file) => {
      if (file && file !== entry.file) dependencies.add(file);
    };
    for (const identifier of entry.identifiers) {
      for (const declaration of byName.get(identifier) ?? []) {
        if (declaration.namespace === entry.namespace || !declaration.namespace || entry.usings.includes(declaration.namespace)) {
          add(declaration.file);
          continue;
        }
        const qualified = new RegExp(`(^|[^\\w.])${escapeRegExp(declaration.qualified)}([^\\w.]|$)`);
        if (qualified.test(entry.source)) add(declaration.file);
      }
    }
    for (const target of [...entry.staticUsings, ...entry.aliasTargets]) {
      for (const file of byQualified.get(target) ?? []) add(file);
    }
  }
  return result;
}

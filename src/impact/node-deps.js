import path from 'node:path';
import {normalizeRelative} from './util.js';

const NODE_EXTENSIONS = ['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts', '.json'];

function stripComments(text) {
  let result = '';
  let quote = null;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    const next = text[index + 1];
    if (quote) {
      result += character;
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'" || character === '`') {
      quote = character;
      result += character;
      continue;
    }
    if (character === '/' && next === '/') {
      while (index < text.length && text[index] !== '\n') {
        result += ' ';
        index += 1;
      }
      result += '\n';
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
      index += 1;
      continue;
    }
    result += character;
  }
  return result;
}

export function scanJavaScript(text) {
  const source = stripComments(String(text).replace(/^#![^\n]*/, ''));
  const specifiers = new Set();
  const patterns = [
    /\bimport\s+(?:type\s+)?(?:[^'";]*?\sfrom\s*)?['"]([^'"]+)['"]/g,
    /\bexport\s+(?:type\s+)?(?:\*|\{[^}]*\})\s+from\s*['"]([^'"]+)['"]/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) specifiers.add(match[1]);
  }
  let dynamic = false;
  for (const match of source.matchAll(/\b(import|require)\s*\(/g)) {
    const rest = source.slice(match.index + match[0].length).trimStart();
    if (!/^['")]/.test(rest)) dynamic = true;
  }
  return {specifiers: [...specifiers].sort(), dynamic};
}

export function resolveJavaScriptSpecifier(fromFile, specifier, fileSet) {
  if (!specifier.startsWith('.') && !specifier.startsWith('/')) {
    if (specifier.startsWith('@/') || specifier.startsWith('~/') || specifier.startsWith('#')) {
      return {target: null, unresolved: specifier};
    }
    return {target: null, unresolved: null};
  }
  const base = specifier.startsWith('/')
    ? normalizeRelative(specifier)
    : normalizeRelative(path.posix.join(path.posix.dirname(fromFile), specifier));
  const candidates = [base];
  for (const extension of NODE_EXTENSIONS) candidates.push(`${base}${extension}`);
  for (const extension of NODE_EXTENSIONS) candidates.push(`${base}/index${extension}`);
  for (const candidate of candidates) {
    if (fileSet.has(candidate)) return {target: candidate, unresolved: null};
  }
  // Keep a logical path so an import of a deleted or renamed module still
  // creates a reverse edge from the importer. Prefer the first extension when
  // the specifier omitted one.
  const extensionless = !/\.[^./]+$/.test(base);
  return {target: extensionless ? candidates[1] : base, unresolved: null};
}

export function isJavaScriptFile(file) {
  return /\.(js|mjs|cjs|jsx|ts|tsx|mts|cts)$/i.test(file);
}

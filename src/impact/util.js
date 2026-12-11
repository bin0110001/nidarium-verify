import crypto from 'node:crypto';

export function toPosix(value) {
  return String(value).replace(/\\/g, '/');
}

export function normalizeRelative(value) {
  let result = toPosix(value).replace(/^\.\//, '');
  while (result.startsWith('/')) result = result.slice(1);
  return result;
}

export function isSafeRelative(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (value.includes('\0')) return false;
  if (/^[A-Za-z]:/.test(value) || value.startsWith('/')) return false;
  return !value.split('/').includes('..');
}

export function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function sha256Text(value) {
  return `sha256:${sha256(value)}`;
}

export function sortedUnique(values) {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right, 'en'));
}

export function sortByPath(values) {
  return [...values].sort((left, right) => left.path.localeCompare(right.path, 'en'));
}

export function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function isDocumentationPath(file) {
  return /(^|\/)(docs?|documentation)\//i.test(file)
    || /(^|\/)(README|CHANGELOG|CONTRIBUTING|LICENSE|NOTICE)(\.[^/]*)?$/i.test(file)
    || /\.(md|mdx|rst|adoc)$/i.test(file);
}

export function isExecutableSourcePath(file) {
  return /\.(js|mjs|cjs|jsx|ts|tsx|py|rb|go|rs|cs|java|kt|swift|php|sh|bash|ps1|gd|lua)$/i.test(file);
}

export function isBuildConfigPath(file) {
  const base = file.split('/').pop();
  return /^(package(-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|tsconfig(\.[^/]*)?\.json|jsconfig\.json|pyproject\.toml|setup\.py|setup\.cfg|requirements[^/]*\.txt|Pipfile(\.lock)?|poetry\.lock|Cargo(\.lock|\.toml)|go\.(mod|sum)|Dockerfile[^/]*|docker-compose[^/]*\.ya?ml|compose[^/]*\.ya?ml|Makefile|\.nvmrc|\.python-version|\.tool-versions|global\.json|project\.godot)$/i.test(base || '');
}

export function isFixturePath(file) {
  return /(^|\/)(fixtures?|__fixtures__|testdata|test-data)(\/|$)/i.test(file)
    || /(^|\/)conftest\.py$/i.test(file);
}

export function extensionOf(file) {
  const match = /(\.[^./]+)$/.exec(file);
  return match ? match[1].toLowerCase() : '';
}

// Workstream 70.4 / 20.5: Deterministic CycloneDX 1.5-compatible SBOM and release provenance builder.
// Parses npm package-lock.json + container image references, flags unpinned refs, strips any URL credentials,
// and computes a canonical reproducible digest.
// Requirements: REQ-DEPLOY-006, REQ-QA-004, REQ-IDN-029.

import crypto from 'node:crypto';
import { redactLog } from './log-redaction.js';

const DIGEST_PIN_RE = /@sha256:([a-f0-9]{64})$/i;
const COMMIT_RE = /^[a-f0-9]{40,64}$/i;

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function canonicalJson(value) {
  return JSON.stringify(value, (_k, v) => (
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map((key) => [key, v[key]]))
      : v
  ));
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function packageNameFromLockPath(pkgPath) {
  const marker = 'node_modules/';
  const idx = pkgPath.lastIndexOf(marker);
  if (idx < 0) return null;
  const name = pkgPath.slice(idx + marker.length).trim();
  return name || null;
}

function encodeNpmPurl(name, version) {
  if (name.startsWith('@')) {
    const [scope, pkg] = name.split('/');
    return `pkg:npm/${encodeURIComponent(scope)}/${encodeURIComponent(pkg ?? '')}@${encodeURIComponent(version)}`;
  }
  return `pkg:npm/${encodeURIComponent(name)}@${encodeURIComponent(version)}`;
}

function parseSriIntegrity(integrity) {
  if (typeof integrity !== 'string' || !integrity.includes('-')) return null;
  const [algRaw, b64] = integrity.split('-', 2);
  const algMap = { sha512: 'SHA-512', sha384: 'SHA-384', sha256: 'SHA-256', sha1: 'SHA-1' };
  const alg = algMap[algRaw.toLowerCase()];
  if (!alg || !b64) return null;
  try {
    const hex = Buffer.from(b64, 'base64').toString('hex');
    return hex ? { alg, content: hex } : null;
  } catch {
    return null;
  }
}

/**
 * Extract deterministic CycloneDX library components from an npm v2/v3 package-lock object.
 */
export function parsePackageLockComponents(lockfile, { includeDev = true, env = process.env } = {}) {
  if (!lockfile || typeof lockfile !== 'object' || !lockfile.packages || typeof lockfile.packages !== 'object') {
    throw new TypeError('A valid npm v2/v3 package-lock object with a packages map is required');
  }

  const components = [];
  const unpinnedDependencies = [];
  const seen = new Set();

  for (const [pkgPath, meta] of Object.entries(lockfile.packages)) {
    if (!pkgPath || !meta || typeof meta !== 'object') continue;
    if (!includeDev && meta.dev === true) continue;

    const name = typeof meta.name === 'string' && meta.name.trim()
      ? meta.name.trim()
      : packageNameFromLockPath(pkgPath);
    const version = typeof meta.version === 'string' ? meta.version.trim() : '';
    if (!name || !version) continue;

    const purl = encodeNpmPurl(name, version);
    const dedupeKey = `${purl}|${meta.dev ? 'dev' : 'prod'}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const hash = parseSriIntegrity(meta.integrity);
    if (!hash && meta.link !== true) {
      unpinnedDependencies.push({ name, version, path: pkgPath, reason: 'missing_integrity_hash' });
    }

    const safeResolved = typeof meta.resolved === 'string'
      ? redactLog(meta.resolved.replace(/\/\/[^/@\s]+:[^/@\s]+@/, '//[REDACTED]@'), env)
      : null;

    components.push({
      type: 'library',
      name,
      version,
      purl,
      scope: meta.dev === true ? 'excluded' : (meta.optional === true ? 'optional' : 'required'),
      ...(typeof meta.license === 'string' && meta.license.trim() ? { licenses: [{ license: { id: meta.license.trim() } }] } : {}),
      hashes: hash ? [hash] : [],
      properties: [
        { name: 'nidarium:dependency-scope', value: meta.dev === true ? 'dev' : 'runtime' },
        ...(safeResolved ? [{ name: 'nidarium:resolved', value: safeResolved }] : []),
      ],
    });
  }

  components.sort((a, b) => a.purl.localeCompare(b.purl) || a.scope.localeCompare(b.scope));
  unpinnedDependencies.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  return deepFreeze({ components, unpinnedDependencies });
}

/**
 * Extract deterministic CycloneDX container components and flag tag-only unpinned image references.
 */
export function parseContainerImageComponents(imageRefs = []) {
  if (!Array.isArray(imageRefs)) throw new TypeError('imageRefs must be an array');

  const components = [];
  const unpinnedImages = [];
  const seen = new Set();

  for (const item of imageRefs) {
    const rawRef = typeof item === 'string' ? item : item?.ref;
    if (typeof rawRef !== 'string' || !rawRef.trim()) continue;
    const ref = rawRef.trim();
    const file = typeof item === 'object' && typeof item.file === 'string' ? item.file : null;
    const service = typeof item === 'object' && typeof item.service === 'string' ? item.service : null;

    const isVariableOrLocal = ref.includes('${') || /^localhost\//i.test(ref);
    const digestMatch = DIGEST_PIN_RE.exec(ref);
    const pinStatus = digestMatch ? 'digest-pinned' : (isVariableOrLocal ? 'variable-or-local' : 'tag-only');

    if (pinStatus === 'tag-only') {
      unpinnedImages.push({ ref, file, service, reason: 'missing_sha256_digest' });
    }

    const dedupeKey = `${ref}|${file ?? ''}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const baseName = ref.replace(DIGEST_PIN_RE, '');
    const colonIdx = baseName.lastIndexOf(':');
    const slashIdx = baseName.lastIndexOf('/');
    const hasTag = colonIdx > slashIdx;
    const name = hasTag ? baseName.slice(0, colonIdx) : baseName;
    const version = digestMatch
      ? `sha256:${digestMatch[1].toLowerCase()}`
      : (hasTag ? baseName.slice(colonIdx + 1) : 'latest');

    components.push({
      type: 'container',
      name,
      version,
      hashes: digestMatch ? [{ alg: 'SHA-256', content: digestMatch[1].toLowerCase() }] : [],
      properties: [
        { name: 'nidarium:image-ref', value: ref },
        { name: 'nidarium:pin-status', value: pinStatus },
        ...(file ? [{ name: 'nidarium:declared-in', value: file }] : []),
        ...(service ? [{ name: 'nidarium:service', value: service }] : []),
      ],
    });
  }

  components.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  unpinnedImages.sort((a, b) => a.ref.localeCompare(b.ref));
  return deepFreeze({ components, unpinnedImages });
}

/**
 * Build a deterministic CycloneDX 1.5 SBOM + provenance manifest with reproducible digest.
 */
export function buildReleaseSbom({
  lockfile,
  containerImages = [],
  source = {},
  generatedAt = '1970-01-01T00:00:00.000Z',
  includeDev = true,
  env = process.env,
} = {}) {
  const npm = parsePackageLockComponents(lockfile, { includeDev, env });
  const containers = parseContainerImageComponents(containerImages);

  const rootMeta = lockfile.packages?.[''] ?? {};
  const appName = typeof rootMeta.name === 'string' && rootMeta.name.trim() ? rootMeta.name.trim() : (lockfile.name ?? 'unknown');
  const appVersion = typeof rootMeta.version === 'string' && rootMeta.version.trim() ? rootMeta.version.trim() : (lockfile.version ?? '0.0.0');

  const commit = typeof source.commit === 'string' && COMMIT_RE.test(source.commit.trim()) ? source.commit.trim().toLowerCase() : null;
  const strictPinCompliant = npm.unpinnedDependencies.length === 0 && containers.unpinnedImages.length === 0;

  const core = {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    version: 1,
    metadata: {
      timestamp: generatedAt,
      component: {
        type: 'application',
        name: appName,
        version: appVersion,
        purl: encodeNpmPurl(appName, appVersion),
      },
    },
    components: [...npm.components, ...containers.components],
    provenance: {
      commit,
      tag: typeof source.tag === 'string' && source.tag.trim() ? source.tag.trim() : null,
      branch: typeof source.branch === 'string' && source.branch.trim() ? source.branch.trim() : null,
      repository: typeof source.repository === 'string' && source.repository.trim()
        ? redactLog(source.repository.trim().replace(/\/\/[^/@\s]+:[^/@\s]+@/, '//[REDACTED]@'), env)
        : null,
      dirty: source.dirty === true,
      lockfileVersion: lockfile.lockfileVersion ?? null,
    },
    audit: {
      npmCount: npm.components.length,
      containerCount: containers.components.length,
      unpinnedDependencies: npm.unpinnedDependencies,
      unpinnedImages: containers.unpinnedImages,
      strictPinCompliant,
    },
  };

  return deepFreeze({
    ...core,
    bomDigest: `sha256:${sha256Hex(canonicalJson(core))}`,
  });
}

/**
 * Recompute and verify the SBOM's canonical SHA-256 digest to detect post-build tampering.
 */
export function verifySbomDigest(sbom) {
  if (!sbom || typeof sbom !== 'object' || typeof sbom.bomDigest !== 'string') return false;
  const { bomDigest, ...core } = sbom;
  return bomDigest === `sha256:${sha256Hex(canonicalJson(core))}`;
}

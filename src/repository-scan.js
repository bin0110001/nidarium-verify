import fs from 'node:fs';
import path from 'node:path';

export const RULES = [
  ['private-key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/],
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['github-token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{50,}\b/],
  ['slack-token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ['openrouter-key', /\bsk-or-v1-[A-Za-z0-9]{20,}\b/],
  ['model-proxy-token', /\bnmp_[0-9a-f]{48}\b/],
  ['anthropic-or-openai-key', /\bsk-(?:ant-)?[A-Za-z0-9_-]{32,}\b/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
  ['credential-url', /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/'"`]+:[^\s@/'"`$]{4,}@[^\s'"`]+/i],
  ['literal-secret-assignment', /\b(?:password|passwd|secret|api[_-]?key|token)\b["']?\s*[:=]\s*["'][A-Za-z0-9+/_=-]{16,}["']/i]
];
export const redact = (text) => text.length > 12 ? `${text.slice(0, 4)}…[${text.length} chars]` : '[redacted]';

export function scanText(label, text, findings) {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].length > 4000) continue;
    for (const [rule, re] of RULES) {
      const match = re.exec(lines[i]);
      if (match) findings.push({rule, where: `${label}:${i + 1}`, sample: redact(match[0])});
    }
  }
}

// Audits Dockerfile, compose.yaml and compose/*.yaml image references for immutable sha256 digest pinning.
export function scanImagePins(rootDir = process.cwd()) {
  const files = [];
  if (fs.existsSync(path.join(rootDir, 'Dockerfile'))) files.push('Dockerfile');
  if (fs.existsSync(path.join(rootDir, 'compose.yaml'))) files.push('compose.yaml');
  const composeDir = path.join(rootDir, 'compose');
  if (fs.existsSync(composeDir)) {
    for (const name of fs.readdirSync(composeDir).filter((n) => n.endsWith('.yaml') || n.endsWith('.yml')).sort()) {
      files.push(`compose/${name}`);
    }
  }
  const refs = [];
  for (const rel of files) {
    const lines = fs.readFileSync(path.join(rootDir, rel), 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      let image = null;
      if (rel === 'Dockerfile') {
        const m = line.match(/^FROM\s+(?:--platform=\S+\s+)?(\S+)/i);
        if (m) image = m[1];
      } else {
        const m = line.match(/^image:\s*['"]?([^'"#\s]+)['"]?/);
        if (m) image = m[1];
      }
      if (!image) continue;
      let kind = 'tag-only';
      if (/@sha256:[0-9a-f]{64}$/i.test(image)) kind = 'digest-pinned';
      else if (image.includes('${')) kind = 'variable-local';
      refs.push({file: rel, line: i + 1, image, kind});
    }
  }
  const unpinned = refs.filter((r) => r.kind === 'tag-only');
  return {filesScanned: files.length, totalRefs: refs.length, digestPinned: refs.filter((r) => r.kind === 'digest-pinned').length, variableLocal: refs.filter((r) => r.kind === 'variable-local').length, unpinned, refs};
}

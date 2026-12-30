import fs from 'node:fs';
import path from 'node:path';
import {STATE_DIR} from './snapshot.js';
import {normalizeRelative, sha256Text} from './util.js';

export const HISTORY_SCHEMA = 'nidarium-verify-history/v1';
export const HISTORY_FILE = 'history.jsonl';

export function historyPath(root) {
  return path.join(root, STATE_DIR, HISTORY_FILE);
}

// One compact line per run. The file is append-only, so an earlier record is
// never rewritten. Runs hold the run lock while they append, so two processes do
// not interleave; each record is also a single write of one line.
export function historyRecord({evidence, evidenceFile = null, root}) {
  let evidenceSha256 = null;
  let evidencePath = null;
  if (evidenceFile && fs.existsSync(evidenceFile)) {
    evidenceSha256 = sha256Text(fs.readFileSync(evidenceFile, 'utf8'));
    const relative = normalizeRelative(path.relative(root, evidenceFile));
    evidencePath = relative.startsWith('..') ? path.resolve(evidenceFile) : relative;
  }
  return {
    schema: HISTORY_SCHEMA,
    recorded_at: evidence.created_at,
    command: evidence.command,
    status: evidence.verification_status,
    scope: {
      kind: evidence.scope.kind,
      delivery: evidence.scope.delivery,
      incremental: evidence.scope.incremental
    },
    head: evidence.workspace.head,
    content_digest: evidence.workspace.content_digest,
    stable: evidence.workspace.stable,
    config_sha256: evidence.config.sha256,
    mode: evidence.selection.mode,
    full_suite: evidence.selection.full_suite,
    selected_count: evidence.selection.selected_count,
    total_count: evidence.selection.total_count,
    selection_ms: evidence.timing.selection_ms,
    evidence_path: evidencePath,
    evidence_sha256: evidenceSha256
  };
}

export function appendHistory(root, record) {
  const file = historyPath(root);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.appendFileSync(file, `${JSON.stringify(record)}\n`, 'utf8');
  return file;
}

// A torn or hand-edited line is counted and skipped; it never hides the lines
// around it.
export function readHistory(root, {limit = null} = {}) {
  const file = historyPath(root);
  if (!fs.existsSync(file)) return {path: normalizeRelative(path.relative(root, file)), records: [], skipped: 0, total: 0};
  const records = [];
  let skipped = 0;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (line.trim() === '') continue;
    try {
      const value = JSON.parse(line);
      if (value && value.schema === HISTORY_SCHEMA) records.push(value);
      else skipped += 1;
    } catch {
      skipped += 1;
    }
  }
  const total = records.length;
  return {
    path: normalizeRelative(path.relative(root, file)),
    records: limit ? records.slice(-limit) : records,
    skipped,
    total
  };
}

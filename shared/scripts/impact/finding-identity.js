import {sha256Text} from './util.js';

export function findingFingerprint(finding) {
  return sha256Text(JSON.stringify([finding.provider, finding.rule, finding.path, finding.message]));
}

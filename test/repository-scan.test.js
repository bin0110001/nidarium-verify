import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {scanText, scanImagePins} from '../shared/scripts/repository-scan.js';

test('pattern scan reports only redacted samples and preserves the long-line cutoff', () => {
  const fake = 'ghp_' + 'x'.repeat(36), found = [];
  scanText('fixture', `normal\n${fake}\n${'x'.repeat(4001)}${fake}`, found);
  assert.equal(found.length, 1);
  assert.equal(found[0].rule, 'github-token');
  assert.equal(found[0].where, 'fixture:2');
  assert.ok(!JSON.stringify(found).includes(fake));
});

test('image scan distinguishes digest, variable and tag references', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-images-'));
  try {
    fs.mkdirSync(path.join(root, 'compose'));
    fs.writeFileSync(path.join(root, 'Dockerfile'), `FROM example.invalid/base@sha256:${'a'.repeat(64)}\n`);
    fs.writeFileSync(path.join(root, 'compose.yaml'), 'services:\n  a:\n    image: example.invalid/app:latest\n');
    fs.writeFileSync(path.join(root, 'compose', 'extra.yml'), 'image: ${LOCAL_IMAGE}\n');
    const result = scanImagePins(root);
    assert.deepEqual([result.filesScanned, result.totalRefs, result.digestPinned, result.variableLocal, result.unpinned.length], [3,3,1,1,1]);
    assert.equal(result.unpinned[0].image, 'example.invalid/app:latest');
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});

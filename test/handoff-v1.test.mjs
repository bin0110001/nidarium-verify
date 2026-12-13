import test from 'node:test';
import assert from 'node:assert/strict';
import {createHandoff} from '../shared/scripts/handoff/index.mjs';

test('REQ-CI-009 preserves route, status and source checks', () => {
  const uid = 'REQ-CI-009';
  const spec = {uid, file: 'x.sdoc', acceptance: 'Proposed', scope: 'Deferred'};
  const {buildRoutes} = createHandoff({routes: [spec], owner: 'verify', ownerMarker: 'verify'});
  const source = '[REQUIREMENT]\nUID: REQ-CI-009\nTITLE: Test\nSTATEMENT: Example\nRELATIONS:\n- TYPE: Parent\n\n';
  const sources = {'x.sdoc': source};
  const matrix = '| REQ-CI-009 | Test | x.sdoc | Proposed | plan | Deferred |';
  const review = '| `REQ-CI-009` | verify |';
  const build = overrides => buildRoutes({sources, matrix, review, ...overrides});
  assert.deepEqual(build()[0].relations, ['- TYPE: Parent']);
  assert.throws(() => build({sources: {...sources, other: source}}), /duplicate UID/);
  assert.throws(() => build({sources: {other: source}}), /source file/);
  assert.throws(() => build({matrix: matrix.replace('Proposed', 'Accepted')}), /acceptance/);
  assert.throws(() => build({matrix: matrix + '\n' + matrix}), /matrix/);
  assert.throws(() => build({review: review.replace('verify', 'runner')}), /route/);
  assert.throws(() => build({review: ''}), /review/);
});

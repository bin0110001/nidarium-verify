import test from 'node:test';
import assert from 'node:assert/strict';
import {validateHandoff} from '../shared/scripts/check-requirement-handoff.js';

test('requirement handoff has no UID loss or duplication and preserves canonical Verify text',()=>{
 const result=validateHandoff();
 assert.deepEqual(result,{total:21,quality:11,artifacts:10,verify:2,external:19,sourceCompared:Boolean(process.env.NIDARIUM_SOURCE_DIR),statementHashes:21});
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {tapProblems as exact} from '../shared/scripts/command-check-v2.js';
import {tapProblems as legacy} from '../shared/scripts/command-check.js';

test('v2 requires exact top-level TAP titles and refuses incomplete evidence',()=>{
 const tap=['TAP version 13','ok 1 - required case suffix','ok 2 - prefix required case','    ok 1 - required case','ok 3 - skipped # SKIP fixture','ok 4 - todo # TODO later','not ok 5 - failed','ok 6 - duplicate','ok 7 - duplicate','ok 8 - good'].join('\n');
 assert.deepEqual(exact(tap,['required case','skipped','todo','failed','duplicate','good']),['required case (0 TAP entries)','skipped (skipped)','todo (todo)','failed (failed)','duplicate (2 TAP entries)']);
 assert.deepEqual(legacy('ok 1 - required case suffix',['required case']),[]);
 assert.deepEqual(exact('ok 1 - required case suffix',['required case']),['required case (0 TAP entries)']);
 assert.deepEqual(exact('OK 1 - required case',['required case']),['required case (0 TAP entries)']);
 assert.deepEqual(exact('ok 1 - exact # literal text\r\n',['exact # literal text']),[]);
});

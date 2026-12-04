import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {probe,tapProblems} from '../src/command-check.js';

test('bounded command probe preserves success, failure, missing executable and timeout outcomes',()=>{
 const ok=probe(process.execPath,['-e',"process.stdout.write('fixture')"]);
 assert.equal(ok.status,0);assert.equal(ok.stdout,'fixture');
 const failed=probe(process.execPath,['-e','process.exit(7)']);assert.equal(failed.status,7);
 const absent=probe(path.join(os.tmpdir(),randomUUID(),'missing-executable'),[]);assert.equal(absent.status,null);assert.equal(absent.error.code,'ENOENT');
 const timeout=probe(process.execPath,['-e','setInterval(()=>{},1000)'],{timeout:400});assert.equal(timeout.status,null);assert.equal(timeout.error.code,'ETIMEDOUT');
});

test('required TAP cases report missing, duplicate, failed and skipped results',()=>{
 const tap=['ok 1 - present','not ok 2 - failed','ok 3 - skipped # SKIP fixture','ok 4 - duplicate','ok 5 - duplicate'].join('\n');
 assert.deepEqual(tapProblems(tap,['present','failed','skipped','duplicate','missing']),['failed (failed)','skipped (skipped)','duplicate (2 TAP entries)','missing (0 TAP entries)']);
});

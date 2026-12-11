import test from 'node:test';
import assert from 'node:assert/strict';
import {runBoundedJsonWorker} from '../shared/scripts/json-worker-v1.js';

const run=(script,options={})=>runBoundedJsonWorker({args:['-e',script],input:{value:'fixture'},env:{},validate:value=>value?.value==='fixture',timeoutMs:3000,unavailable:()=>new Error('fixture unavailable'),...options});
test('bounded JSON worker passes input and accepts only the caller-validated result',async()=>{
 const echo="let s='';process.stdin.on('data',c=>s+=c);process.stdin.on('end',()=>process.stdout.write(s));";
 assert.deepEqual(await run(echo),{value:'fixture'});
 await assert.rejects(run(echo,{validate:()=>false}),/fixture unavailable/);
 await assert.rejects(run(echo,{validate:()=>{throw Error('secret');}}),error=>error.message==='fixture unavailable');
});
test('bounded JSON worker refuses invalid, oversized, failed and stalled child output',async()=>{
 for(const script of ["process.stdout.write('bad')","process.stdout.write('x'.repeat(5000))","process.stdout.write('{}');process.exitCode=1","setInterval(()=>{},1000)"]){
  await assert.rejects(run(script,{timeoutMs:script.startsWith('setInterval')?100:3000}),error=>error.message==='fixture unavailable');
 }
 await assert.rejects(run('',{executable:'nonexistent-fixture-executable'}),/fixture unavailable/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import fs from 'node:fs';
import {probe,tapProblems,captureSuite,spawnLogged,logTail} from '../shared/scripts/command-check.js';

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

test('suite output is visible on disk before the child finishes',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'verify-live-capture-')),file=path.join(dir,'live.tap'),gate=path.join(dir,'gate');
 const moduleUrl=pathToFileURL(path.resolve('shared/scripts/command-check.js')).href;
 const inner=`process.stdout.write('started\\n');setInterval(()=>{if(require('fs').existsSync(${JSON.stringify(gate)}))process.exit(0)},20);setTimeout(()=>process.exit(9),10000)`;
 const program=`import {captureSuite} from ${JSON.stringify(moduleUrl)}; captureSuite(process.execPath,['-e',${JSON.stringify(inner)}],${JSON.stringify(file)});`;
 const child=spawn(process.execPath,['--input-type=module','-e',program],{stdio:'ignore'});
 const exit=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));});
 try{
  const deadline=Date.now()+5000;
  while((!fs.existsSync(file)||!fs.readFileSync(file,'utf8').includes('started'))&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,20));
  assert.match(fs.readFileSync(file,'utf8'),/started/);
  assert.equal(fs.existsSync(`${file}.exit`),false,'completion marker must not exist while the child is running');
  fs.writeFileSync(gate,'go');
  assert.deepEqual(await exit,{code:0,signal:null});
  assert.match(fs.readFileSync(`${file}.exit`,'utf8'),/^0\n/);
 }finally{if(child.exitCode===null&&child.signalCode===null){fs.writeFileSync(gate,'go');await exit.catch(()=>{});}fs.rmSync(dir,{recursive:true,force:true});}
});

test('suite capture retains output and exit information for failures and timeouts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-capture-'));
  try {
    const failed = path.join(dir, 'failure.tap');
    const result = captureSuite(process.execPath, ['-e', "process.stdout.write('case output\\n');process.stderr.write('diagnostic\\n');process.exit(7)"], failed);
    assert.equal(result.status, 7);
    assert.match(fs.readFileSync(failed, 'utf8'), /case output/);
    assert.match(fs.readFileSync(failed, 'utf8'), /diagnostic/);
    assert.match(fs.readFileSync(`${failed}.exit`, 'utf8'), /^7\n/);
    const timed = path.join(dir, 'timeout.tap');
    const timeout = captureSuite(process.execPath, ['-e', "process.stdout.write('started\\n');setInterval(()=>{},1000)"], timed, {timeout: 1000});
    assert.equal(timeout.error?.code, 'ETIMEDOUT');
    assert.match(fs.readFileSync(timed, 'utf8'), /started/);
    assert.match(fs.readFileSync(`${timed}.exit`, 'utf8'), /ETIMEDOUT/);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});


test('file-backed command logging appends output and retains error and timeout behavior',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'verify-log-')),file=path.join(dir,'child.log');
 try{
  fs.writeFileSync(file,'existing\n');
  assert.equal(spawnLogged(process.execPath,['-e',"process.stdout.write('out\\n');process.stderr.write('err\\n')"],file).status,0);
  assert.match(fs.readFileSync(file,'utf8'),/existing/);assert.match(fs.readFileSync(file,'utf8'),/out/);assert.match(logTail(file),/err/);
  assert.throws(()=>spawnLogged(path.join(dir,'missing-command'),[],file),error=>error.code==='ENOENT');
  assert.throws(()=>spawnLogged(process.execPath,['-e','setInterval(()=>{},1000)'],file,{timeout:200}),error=>error.code==='ETIMEDOUT');
  assert.equal(logTail(path.join(dir,'absent')),'');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

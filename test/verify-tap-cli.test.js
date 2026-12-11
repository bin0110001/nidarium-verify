import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const cli=fileURLToPath(new URL('../shared/scripts/verify-tap.js',import.meta.url));
const tap=(status='ok',suffix='')=>`${status} 1 - fixture${suffix}\n1..1\n# tests 1\n# suites 0\n# pass ${status==='ok'?1:0}\n# fail ${status==='ok'?0:1}\n# cancelled 0\n# skipped ${suffix?1:0}\n`;
test('standalone TAP command captures checks and refuses missing, skipped or failed evidence',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'verify-cli-'));
 try{
  const run=(name,output,extra=[])=>spawnSync(process.execPath,[cli,'--log',path.join(dir,name),'--require','fixture',...extra,'--',process.execPath,'-e',`process.stdout.write(${JSON.stringify(output)})`],{encoding:'utf8'});
  const ok=run('ok.tap',tap());assert.equal(ok.status,0);assert.equal(JSON.parse(ok.stdout).outcome,'pass');assert.equal(fs.readFileSync(path.join(dir,'ok.tap'),'utf8'),tap());assert.match(fs.readFileSync(path.join(dir,'ok.tap.exit'),'utf8'),/^0\n/);
  const skipped=run('skipped.tap',tap('ok',' # SKIP fixture'));assert.equal(skipped.status,1);assert.match(JSON.parse(skipped.stdout).requiredProblems[0],/skipped/);
  const missing=run('missing.tap',tap().replace('fixture','other'));assert.equal(missing.status,1);assert.match(JSON.parse(missing.stdout).requiredProblems[0],/0 TAP entries/);
  const failed=run('failed.tap',tap('not ok'));assert.equal(failed.status,1);
  const incomplete=run('incomplete.tap','ok 1 - fixture\n');assert.equal(incomplete.status,1);
  const inconsistent=run('inconsistent.tap',tap().replace('# pass 1','# pass 2'));assert.equal(inconsistent.status,1);assert.equal(JSON.parse(inconsistent.stdout).countProblem,'inconsistent TAP totals');
  const exact=run('exact.tap',tap(),['--require-exact','fixture']);assert.equal(exact.status,0);
  const misleading=run('misleading.tap',tap().replace('fixture','fixture suffix'),['--require-exact','fixture']);assert.equal(misleading.status,1);assert.match(JSON.parse(misleading.stdout).requiredProblems[0],/0 TAP entries/);
  const todo=run('todo.tap',tap('ok',' # TODO later'),['--require-exact','fixture']);assert.equal(todo.status,1);assert.match(JSON.parse(todo.stdout).requiredProblems[0],/todo/);
  const existing=run('ok.tap',tap());assert.equal(existing.status,2);assert.equal(fs.readFileSync(path.join(dir,'ok.tap'),'utf8'),tap());
  fs.writeFileSync(path.join(dir,'blocked.tap.exit'),'existing');
  const blocked=run('blocked.tap',tap());assert.equal(blocked.status,2);assert.equal(fs.existsSync(path.join(dir,'blocked.tap')),false);
  const invalid=spawnSync(process.execPath,[cli,'--log',path.join(dir,'bad.tap'),'--timeout','0','--',process.execPath],{encoding:'utf8'});assert.equal(invalid.status,2);
  const timed=spawnSync(process.execPath,[cli,'--log',path.join(dir,'timeout.tap'),'--timeout','200','--',process.execPath,'-e','setInterval(()=>{},1000)'],{encoding:'utf8'});assert.equal(timed.status,1);assert.equal(JSON.parse(timed.stdout).error,'ETIMEDOUT');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

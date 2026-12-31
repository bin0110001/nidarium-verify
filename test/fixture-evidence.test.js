// REQ-REC-024, REQ-QA-008
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixtureProbe,fixtureSelection,fixtureOutcome,replayFixture,assertions} from '@nidarium/verify/fixture-evidence/v1';

test('native fixture names are literal, bounded and anchored',()=>{
 const title='REQ-A-001: [x]+ / a.* (one)? $|two';
 const re=new RegExp(fixtureSelection(title).split('=')[1]);
 assert.ok(re.test(title));
 for(const other of ['two','REQ-A-001: x / abc','prefix '+title,title+' suffix'])assert.ok(!re.test(other));
 for(const invalid of ['','x\n','a'.repeat(241),null])assert.throws(()=>fixtureSelection(invalid));
});
test('only two complete isolated passes match a named fixture',()=>{
 const pass={tests:1,pass:1,fail:0,skipped:0};
 for(const bad of [null,{},...['tests','pass','fail','cancelled','skipped','todo'].map(k=>({...pass,[k]:2}))]){
  assert.equal(fixtureOutcome(bad),'incomplete');
  let i=0;
  assert.equal(replayFixture('example',()=>i++?bad:pass),'incomplete');
 }
 let calls=0;
 assert.equal(replayFixture('example',selector=>{calls++;assert.equal(selector,'--test-name-pattern=^example$');return pass}),'matched');
 assert.equal(calls,2);
 assert.equal(replayFixture('example',()=>({...pass,pass:0,fail:1})),'failed');
});
test('link a named assertion to its injected provider through a local fixture without executing the setup',()=>{
 const ref=name=>({type:'Identifier',name});
 const imp=(value,name)=>({type:'ImportDeclaration',source:{value},specifiers:[{type:'ImportDefaultSpecifier',local:ref(name)}]});
 const call=(name,...args)=>({type:'CallExpression',callee:ref(name),arguments:args});
 const id='REQ-A-001',title=id+' uses a memory store';
 const setup={type:'FunctionDeclaration',id:ref('fixture'),body:{type:'BlockStatement',body:[call('provider',{type:'ObjectExpression'})]}};
 const fn={type:'ArrowFunctionExpression',params:[],body:{type:'BlockStatement',body:[call('fixture'),call('assert',ref('ok'))]}};
 const body=[imp('node:test','test'),imp('node:assert/strict','assert'),imp('../lib.js','provider'),setup,
  {expression:call('test',{type:'Literal',value:title},fn)}];
 const found=[];
 const scan=()=>[...assertions('source','test/a.js',new Set([id]),new Set(['lib.js']),new Set(),null,
  {parse:()=>({body}),native:item=>found.push(item)})];
 assert.deepEqual(scan(),[]);
 assert.equal(found[0].title,title);
 assert.equal(found[0].module,'lib.js');
 setup.body.body=[];
 scan();assert.equal(found.length,1);
});

import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
test('REQ-QA-008 a passing file with zero named matches is not a fixture pass',()=>{
 const dir=mkdtempSync(join(tmpdir(),'verify-replay-'));
 try{
  const file='test/a.test.js';
  mkdirSync(join(dir,'test'));
  writeFileSync(join(dir,'package.json'),'{"type":"module"}');
  writeFileSync(join(dir,file),"import test from 'node:test';test('example (1)',()=>{});test('other',()=>{throw Error()})");
  const env={...process.env};delete env.NODE_TEST_CONTEXT;
  for(const title of ['example (1)','other','absent']){
   writeFileSync(join(dir,'probe.js'),fixtureProbe(file,title));
   const r=spawnSync(process.execPath,['--test','probe.js'],{cwd:dir,env,timeout:10000});
   assert.equal(r.status,title==='example (1)'?0:1);
  }
  assert.throws(()=>fixtureProbe('test/../main.js','example'));
 }finally{rmSync(dir,{recursive:true,force:true})}
});

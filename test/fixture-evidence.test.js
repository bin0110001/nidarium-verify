// REQ-REC-024, REQ-QA-008
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixtureGroup,fixtureDependencies,fixtureProbe,fixtureSelection,fixtureOutcome,replayFixture,assertions} from '@nidarium/verify/fixture-evidence/v1';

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

test('REQ-REC-024 trace an aliased helper into a called service method only',()=>{
 const id='REQ-A-002',file='test/case.test.js',provider='extensions/demo.js';
 const ref=name=>({type:'Identifier',name});
 const call=(name,...args)=>({type:'CallExpression',callee:ref(name),arguments:args});
 const imp=(value,name,original=name)=>({type:'ImportDeclaration',source:{value},specifiers:[{type:'ImportSpecifier',local:ref(name),imported:ref(original)}]});
 const fn=(name,body)=>({type:'FunctionDeclaration',id:ref(name),body:{type:'BlockStatement',body}});
 const exp=(name,...rows)=>({type:'ExportNamedDeclaration',declaration:fn(name,rows)});
 const method={type:'MemberExpression',object:call('service'),property:ref('load')};
 const helper=[imp('../../src/service.js','service'),exp('exercise',{type:'CallExpression',callee:method,arguments:[]})];
 const service=[imp('../extensions/demo.js','create'),exp('service',{type:'ReturnStatement',argument:{type:'ObjectExpression',properties:[
  {key:ref('load'),kind:'init',value:{type:'ArrowFunctionExpression',body:call('create')}}
 ]}})];
 const test={type:'ArrowFunctionExpression',params:[],body:fn('body',[call('check'),call('run')]).body};
 const baseline=[imp('node:test','test'),imp('node:assert/strict','check','ok'),imp('./helpers/start.js','run','exercise'),
  {expression:call('test',{type:'Literal',value:id+' sample'},test)}];
 const texts=new Map([[file,"import {exercise as run} from './helpers/start.js'"],
  ['test/helpers/start.js',"import {service} from '../../src/service.js'"],
  ['src/service.js',"import {create} from '../extensions/demo.js'"]]);
 const read=f=>texts.get(f),parse=t=>({body:[baseline,helper,service][[...texts.values()].indexOf(t)]});
 const sources=new Set([provider]),found=[];
 const scan=()=>{
  const dependencies=fixtureDependencies({files:texts.keys(),read,sources,parse});
  Array.from(assertions(read(file),file,new Set([id]),sources,new Set(),read,{parse,dependencies,native:x=>found.push(x)}));
 };
 scan();assert.equal(found[0].symbol,'create');
 method.property=ref('other');scan();
 method.property=ref('load');method.computed=true;scan();
 method.computed=false;texts.delete('src/service.js');scan();
 assert.equal(found.length,1);
});

test('REQ-REC-024 every distinct case for one provider must match twice',()=>{
 const one={id:'A',module:'provider.js',symbol:'make',baseline:'test/example.test.js',title:'a'};
 const two={...one,title:'b'};
 const group=fixtureGroup([two,one]);
 assert.deepEqual(group.titles,['a','b']);
 const pass={tests:1,pass:1,fail:0,skipped:0};
 let n=0;
 assert.equal(group.replay(()=>++n===4?null:pass),'incomplete');
 assert.equal(n,4);
 for(const other of [one,{...two,symbol:'other'},{...two,baseline:'other'},{...two,module:'other'}])
  assert.equal(fixtureGroup([one,other]),null);
 assert.equal(fixtureGroup(Array.from({length:5},(_,i)=>({...one,title:String(i)}))),null);
});

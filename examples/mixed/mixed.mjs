// Independent host for Verify #3. Use Node 22+, an absolute Python path and local scratch.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {isAbsolute,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createGateVerifier} from '@nidarium/verify/in-flight/v1';

const python=process.argv[2], repeats=Number(process.argv[3]??10);
assert(isAbsolute(python)&&Number.isInteger(repeats)&&repeats>0);
const versions=[process.version,execFileSync(python,['-I','-V'],{encoding:'utf8'}).trim()];
const hash=(data,algo='sha256')=>createHash(algo).update(data).digest('hex');
const oid=(kind,data)=>hash(Buffer.concat([Buffer.from(kind+' '+data.length+'\0'),data]),'sha1');
const code=Object.fromEntries(['validate.mjs','unique.py'].map(path=>[path,readFileSync(path)]));
const manifest='{"private":true,"scripts":{"test":"node validate.mjs"}}';
const trees=new Map(), defs={};
const env={...process.env};
const base=oid('commit',Buffer.from('tree '+oid('tree',Buffer.alloc(0))+'\nauthor Local <a@localhost> 1 +0000\ncommitter Local <a@localhost> 1 +0000\n\nfixture\n'));
for(const [idx,label] of ['a','b','c','bad'].entries()){
  const cwd=resolve('fixtures',label);
  mkdirSync(cwd,{recursive:true});
  const rows=Array.from({length:12000},(_,i)=>({id:i+1,amount:(i*37+idx)%401}));
  if(label==='bad') rows.at(-1).id=1;
  const files={...code,'package.json':Buffer.from(manifest),'records.json':Buffer.from(JSON.stringify(rows))};
  const tree=oid('tree',Buffer.concat(Object.keys(files).sort().flatMap(name=>{
    writeFileSync(resolve(cwd,name),files[name]);
    return [Buffer.from('100644 '+name+'\0'),Buffer.from(oid('blob',files[name]),'hex')];
  })));
  trees.set(tree,{cwd,label});
  defs[label]={immutable:true,repository:hash('verify-local-ledger'),base,candidate:tree,integration:tree,
    toolchain:hash(JSON.stringify(versions)),environment:hash(JSON.stringify(env)),manifest,
    files:Object.keys(files),tools:['node','python','npm']};
}
const scenarios={burst:['a','a','a'],mixed:['a','a','b'],distinct:['a','b','c'],
  partial:['a','a','b'],failure:['bad','bad','c'],cancel:['a','a','c']};

async function run(kind,shared){
  const labels=scenarios[kind], children=[], grants=[], decisions=[];
  const approved={id:'ledger',maxAgeMs:15000,policy:hash('ledger-checks-v1'),manifest:hash(manifest),
    commands:{node:[process.execPath,'validate.mjs'],python:[python,'-I','-B','unique.py',...(kind==='partial'?['--wait']:[])]},
    gates:['node','python']};
  function authorize(n){
    grants.push(n);
    return {...defs[labels[n]],approved};
  }
  const t0=performance.now(), before=process.cpuUsage(), now=()=>performance.now()-t0;
  function launch({binding,command,gate,signal,executionId}){
    const {cwd,label}=trees.get(binding.integration);
    assert.deepEqual(command,approved.commands[gate]);
    const record={executionId,label,gate,start:now()};
    const child=spawn(command[0],command.slice(1),{cwd,env,stdio:['pipe','pipe','pipe'],windowsHide:true});
    record.pid=child.pid;
    let out='',err='';
    child.stdout.on('data',chunk=>out+=chunk);
    child.stderr.on('data',chunk=>err+=chunk);
    child.stdin.on('error',()=>{});
    const done=new Promise((res,rej)=>{
      child.once('error',rej);
      child.once('close',(code,sig)=>{
        Object.assign(record,{end:now(),code,sig});
        if(out.trim()) {
          try { record.cpuMs=JSON.parse(out).cpuMs; } catch(e){rej(e);return;}
        }
        if(err) {rej(new Error(err));return;}
        res(code===0?'passed':'failed');
      });
    });
    signal.addEventListener('abort',()=>{record.stop=now();child.kill();},{once:true});
    children.push({record,child,done});
    return {isRunning:()=>child.exitCode===null && child.signalCode===null && !child.killed,done};
  }
  const make=()=>createGateVerifier({authorize,launch,now});
  const v=make(),controller=new AbortController();
  function submit(n){
    const start=now();
    decisions.push((shared?v:make()).submit(n,{signal:n===0?controller.signal:undefined})
      .then(receipt=>({n,latency:now()-start,receipt})));
  }
  submit(0);
  if(kind==='partial') await children[0].done;
  else await delay(5);
  submit(1);
  if(kind==='cancel') controller.abort();
  await delay(7);
  submit(2);
  if(kind==='partial') for(const c of children) if(c.record.gate==='python') c.child.stdin.end('go\n');
  const requests=await Promise.all(decisions);
  await Promise.all(children.map(c=>c.done));
  const wallMs=now(), usage=process.cpuUsage(before);
  const hostCpuMs=(usage.user+usage.system)/1000;
  const executions=children.map(c=>c.record);
  const cpuMs=executions.every(e=>Number.isFinite(e.cpuMs))?hostCpuMs+executions.reduce((s,e)=>s+e.cpuMs,0):null;
  assert.deepEqual(grants,[0,1,2]);
  assert.equal(new Set(requests.map(r=>r.receipt.requestId)).size,3);
  for(const {n,receipt:r} of requests){
    assert.equal(r.status,kind==='cancel'&&n===0?'cancelled':labels[n]==='bad'?'failed':'passed');
    assert.deepEqual(r.results.map(g=>g.gate),approved.gates);
    for(const g of r.results){
      const e=executions.find(e=>e.executionId===g.executionId);
      assert.equal(e.label,labels[n]); assert.equal(e.gate,g.gate);
      assert(g.fresh);
      if(!shared) assert(!g.joined);
      if(g.joined) assert(e.start<=g.attached && e.end>=g.attached);
      if(r.status!=='cancelled') {
        assert.equal(e.code,g.gate==='python' && e.label==='bad'?7:0);
        assert.equal(g.outcome,e.code===0?'passed':'failed');
      }
    }
  }
  if(!shared || kind==='distinct') assert.equal(executions.length,6);
  if(kind==='partial' && shared) assert.deepEqual(requests[1].receipt.results.map(g=>g.joined),[false,true]);
  return {kind,shared,wallMs,hostCpuMs,cpuMs,requests,executions};
}
const pairs=[];
for(const shared of [false,true]) await run('mixed',shared);
const names=Object.keys(scenarios);
for(let i=0;i<repeats;i++){
  for(let k=0;k<names.length;k++){
    const kind=names[(k+i)%names.length], pair={i,kind};
    for(const shared of (i+names.indexOf(kind))%2?[true,false]:[false,true]){
      pair[shared?'shared':'baseline']=await run(kind,shared);
    }
    pairs.push(pair);
  }
  console.log('paired round',i+1);
}
writeFileSync('trials.json',JSON.stringify({versions,repeats,scenarios,pairs},null,2));

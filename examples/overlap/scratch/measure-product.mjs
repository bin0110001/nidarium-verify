// Exercise the in-flight/v1 export against the same approved fixtures and real gates.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createGateVerifier} from '@nidarium/verify/in-flight/v1';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const hash = data=>createHash('sha256').update(data).digest('hex');

export async function measure(pair,independent=false) {
  const start = performance.now(), now = ()=>performance.now()-start;
  const children = [], authorized = [];
  const plans = new Map();
  function launch({gate,binding,command,executionId,signal}) {
    const plan = plans.get(JSON.stringify([binding.repository,binding.base,binding.candidate,
      binding.integration,binding.toolchain,binding.environment,binding.policy,binding.commands]));
    assert.deepEqual(command,plan.trusted.identity.commands[gate]);
    const [exe,...args] = plan.commands[gate];
    const record = {gate,start:now(),execution:executionId};
    const proc = spawn(exe,args,{cwd:plan.dir,env:plan.env,stdio:['pipe','pipe','ignore']});
    const ready = Promise.withResolvers(), done = Promise.withResolvers();
    proc.stdin.on('error',()=>proc.kill());
    proc.once('error',ready.reject);
    proc.stdout.once('data',data=>{
      record.ready = now();
      record.pid = proc.pid;
      if (data.toString().trim()==='ready') ready.resolve();
      else ready.reject(new Error('invalid readiness'));
    });
    proc.once('close',(code,signal)=>{
      Object.assign(record,{code,signal,end:now()});
      ready.reject(new Error('closed before ready'));
      done.resolve(code===0 && !signal ? 'passed' : 'failed');
    });
    children.push({proc,record,ready:ready.promise,done:done.promise});
    signal.addEventListener('abort',()=>proc.kill(),{once:true});
    return {isRunning:()=>proc.exitCode===null && proc.signalCode===null && !proc.killed,
      done:done.promise};
  }
  const make = ()=>createGateVerifier({now,launch,authorize:id=>{
    authorized.push(id);
    const plan = id==='B' ? pair.B : pair.A;
    const read = plan.read();
    assert.deepEqual(read,plan.trusted);
    const {repository,base,candidate,integration,environment,commands} = read.identity;
    const toolchain = hash(JSON.stringify(read.identity.toolchain));
    const policy = hash(JSON.stringify(read.identity.policy));
    plans.set(JSON.stringify([repository,base,candidate,integration,toolchain,environment,policy,
      hash(JSON.stringify(commands))]),plan);
    return {immutable:true,repository,base,candidate,integration,environment,toolchain,
      files:['check.py','package.json','check.cjs','value'],tools:['node','python','npm'],
      manifest:readFileSync(join(plan.dir,'package.json'),'utf8'),
      approved:{id:'fixture',gates:['node','python'],commands,policy,maxAgeMs:read.maxAgeMs,
        manifest:hash('{"scripts":{"test":"node check.cjs"}}')}};
  }});
  const verifier = make();
  const wait = ()=>Promise.all(children.map(c=>c.ready));
  async function release(batch) {
    for (const {proc,record} of batch) {
      record.release = now();
      proc.stdin.end('go\n');
    }
    await Promise.all(batch.map(c=>c.done));
  }
  try {
    const a = verifier.submit('A');
    await wait();
    const b = (independent ? make() : verifier).submit('B');
    await wait();
    const first = children.slice();
    const share = !independent && pair.change==='control';
    assert.equal(first.length,share ? 2 : 4);
    assert.equal(new Set(first.map(c=>c.record.pid)).size,first.length);
    await release(first);
    const c = verifier.submit('C');
    await wait();
    await release(children.slice(first.length));
    const requests = await Promise.all([a,b,c]);
    assert.deepEqual(authorized,['A','B','C']);
    assert.equal(children.length,first.length+2);
    for (const [index,req] of requests.entries()) {
      req.label = authorized[index];
      assert.equal(req.status,'passed');
      assert.deepEqual(req.results.map(r=>r.gate),['node','python']);
      for (const [i,r] of req.results.entries()) {
        const child = children[(index===2 ? first.length : index===1 && !share ? 2 : 0)+i];
        assert.equal(r.joined,index===1 && share);
        assert.equal(child.record.gate,r.gate);
        assert(r.start<=child.record.start && child.record.end<=r.end);
        if (child.record.execution) assert.equal(r.executionId,child.record.execution);
        child.record.execution = r.executionId;
      }
    }
    assert.equal(new Set(children.map(c=>c.record.execution)).size,children.length);
    return {change:pair.change,independent,elapsedMs:now(),firstStarts:first.length,
      executions:children.map(c=>c.record),requests};
  } finally {
    for (const c of children) if (c.proc.exitCode===null) c.proc.kill();
    await Promise.allSettled(children.flatMap(c=>[c.ready,c.done]));
  }
}

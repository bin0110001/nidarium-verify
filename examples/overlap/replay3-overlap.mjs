// Local replay for REQ-AUTO-PROFILE-001 and proposed REQ-AUTO-PROFILE-002.
// Children block on stdin so the join depends on readiness, never a sleep.
import {variants,checkPair} from './replay3-identity.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {profile, verifyProfile} from '@nidarium/verify/trusted-profile/v1';

export async function overlap({cwd,write,git,options,commands,versions}) {
  write('check.cjs', `console.log('ready');
process.stdin.once('data', () => {
  require('node:assert/strict').equal(require('fs').readFileSync('value','utf8'),'3');
  process.stdin.pause();
});`);
  write('check.py', `from pathlib import Path
print('ready', flush=True)
if input() == 'fail': raise SystemExit(7)
if Path('value').read_text() != '3': raise SystemExit(1)`);
  const repository = randomUUID();
  const base = git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid',
    'commit-tree',options().base,'-m','fixture base');
  write('value','2');
  const candidate = options().tree;
  write('value','3');
  const integration = options().tree;
  assert.notEqual(candidate,integration);
  const maxAgeMs = 15000; // Fixture bound only, not a product freshness policy.
  const inputs = () => {
    const expected = profile({...options(),base});
    assert.equal(expected.tree,integration);
    const environment = createHash('sha256').update(JSON.stringify(process.env)).digest('hex');
    return {repository,candidate,expected,versions,environment,maxAgeMs};
  };
  const trusted = inputs();

  const standard = {read:inputs,trusted,commands,dir:cwd,env:process.env};
  async function trial(shared,scenario='overlap',pair=null) {
    const start = performance.now();
    const now = () => performance.now()-start;
    const active = new Map(), starts = [];
    function launch(gate,key,plan,bound) {
      const [exe,...args] = plan.commands[gate];
      const ready = Promise.withResolvers(), done = Promise.withResolvers();
      const record = {gate,id:randomUUID(),startMs:now()};
      record.binding = createHash("sha256").update(JSON.stringify(bound)).digest("hex");
      const child = spawn(exe,args,{cwd:plan.dir,env:plan.env,timeout:bound.maxAgeMs,stdio:['pipe','pipe','ignore']});
      const flight = {record,child,subscribers:new Set(),ready:ready.promise,done:done.promise};
      starts.push(flight);
      active.set(key,flight);
      child.on('error',error => ready.reject(error));
      child.stdin.on('error',() => child.kill());
      child.stdout.once('data',data => {
        record.pid = child.pid;
        record.readyMs = now();
        if (data.toString().trim() === 'ready') ready.resolve();
        else ready.reject(new Error('unexpected gate handshake'));
      });
      child.once('close',(code,signal) => {
        active.delete(key);
        Object.assign(record,{endMs:now(),code,signal});
        ready.reject(new Error('gate closed before readiness'));
        done.resolve(record);
      });
      return flight;
    }
    function submit(id) {
      const arrivalMs = now(), plan = pair?.[id] ?? standard, bound = plan.read();
      assert.deepEqual(bound,plan.trusted);
      const gates = bound.expected.mandatory.map(gate => {
        const key = JSON.stringify([bound,gate,shared ? null : id]);
        const running = active.get(key);
        const flight = running ?? launch(gate,key,plan,bound);
        const attachedMs = now();
        assert.equal(flight.child.exitCode,null);
        assert(attachedMs-flight.record.startMs < bound.maxAgeMs);
        flight.subscribers.add(id);
        return {flight,attachedMs,joined:Boolean(running)};
      });
      return {id,arrivalMs,bound,gates};
    }
    const waitReady = () => Promise.all(starts.map(f => f.ready));
    async function finish(flights) {
      for (const f of flights) {
        const r = f.record;
        r.releaseMs = now();
        r.subscribers = [...f.subscribers];
        assert(r.subscribers.length);
        const fault = r.gate==='python' ? scenario : '';
        if (fault==='interrupt' || fault==='timeout') {
          if (fault==='timeout') {
            r.timeoutMs = 50;
            const deadline = r.releaseMs+r.timeoutMs;
            while (now()<deadline) await new Promise(resolve=>setTimeout(resolve,deadline-now()));
          }
          r.stopMs = now();
          assert(f.child.kill());
          r.stopReason = fault;
        } else {
          f.child.stdin.end(fault==='failure' ? 'fail\n' : 'go\n');
        }
      }
      await Promise.all(flights.map(f => f.done));
    }
    function cancel({id,arrivalMs,bound,gates}) {
      const decisionMs = now();
      const results = gates.map(({flight,attachedMs,joined}) => {
        assert.equal(flight.child.exitCode,null);
        assert(flight.subscribers.delete(id));
        assert.equal(flight.subscribers.size,1);
        // Snapshot now, without copying the survivor's eventual outcome.
        return {...flight.record,attachedMs,joined,outcome:'cancelled'};
      });
      return {id,arrivalMs,decisionMs,elapsedMs:decisionMs-arrivalMs,bound,results,
        status:'cancelled',passed:[]};
    }
    function decide({id,arrivalMs,bound,gates}) {
      assert.deepEqual((pair?.[id] ?? standard).read(),bound);
      const decisionMs = now();
      // Advance the fixture clock between A's decision and B's. Wall timings stay real.
      const clockAdvanceMs = scenario==='expiry' && id==='B' ? maxAgeMs : 0;
      const results = gates.map(({flight,attachedMs,joined}) => {
        const r = flight.record;
        assert(r.subscribers.includes(id));
        assert(attachedMs <= r.releaseMs && r.releaseMs <= r.endMs);
        if (joined) assert(r.readyMs <= arrivalMs);
        const ageMs = decisionMs+clockAdvanceMs-r.startMs;
        const fresh = ageMs < bound.maxAgeMs;
        const outcome = r.stopReason ?? (r.code!==0 || r.signal ? 'failed' :
          fresh ? 'passed' : 'expired');
        return {...r,attachedMs,joined,ageMs,fresh,outcome,durationMs:r.endMs-r.startMs};
      });
      const passed = results.filter(r=>r.outcome==='passed').map(r=>r.gate);
      const status = results.find(r=>r.outcome!=='passed')?.outcome ?? 'passed';
      const verify = () => verifyProfile(bound.expected,{profile:(pair?.[id] ?? standard).trusted.expected,passed});
      if (status==='passed') assert(verify());
      else assert.throws(verify);
      return {id,arrivalMs,decisionMs,clockAdvanceMs,elapsedMs:decisionMs-arrivalMs,
        bound,results,passed,status};
    }
    async function exercise(a) {
      const early = scenario==='nodeFirst' ? 'node' : scenario==='pythonFirst' ? 'python' : null;
      if (early) await finish(starts.filter(f=>f.record.gate===early));
      const b = submit('B');
      await waitReady();
      const cancelled = scenario==='cancelA' ? cancel(a) : scenario==='cancelB' ? cancel(b) : null;
      await finish([...active.values()]);
      assert.equal(active.size,0);
      const requests = [a,b].map(req=>cancelled?.id===req.id ? cancelled : decide(req));
      const expected = {
        expiry:['passed','expired'],cancelA:['cancelled','passed'],cancelB:['passed','cancelled'],
        failure:['failed','failed'],interrupt:['interrupt','interrupt'],timeout:['timeout','timeout'],
        nodeFirst:['passed','passed'],pythonFirst:['passed','passed']
      };
      assert.deepEqual(requests.map(r=>r.status),expected[scenario]);
      assert.equal(starts.length,early ? 3 : 2);
      if (scenario==='expiry') {
        assert(requests[1].results.every(r=>!r.fresh && r.code===0));
      }
      if (['failure','interrupt','timeout'].includes(scenario)) {
        for (const req of requests) assert.deepEqual(req.passed,['node']);
      }
      for (const [i,r] of requests[0].results.entries()) {
        const peer = requests[1].results[i];
        assert.equal(peer.joined,r.gate!==early);
        assert.equal(peer.id===r.id,peer.joined);
        if (!peer.joined) assert(r.endMs<=b.arrivalMs && peer.startMs>=b.arrivalMs);
      }
      const executions = starts.map(f=>f.record);
      for (const r of executions) {
        if (r.gate==='python' && scenario==='failure') assert.equal(r.code,7);
        else if (r.stopReason) {
          assert(r.code!==0 || r.signal);
          if (r.timeoutMs) assert(r.stopMs-r.releaseMs >= r.timeoutMs);
        } else assert.equal(r.code,0);
      }
      return {scenario,elapsedMs:now(),executions,requests};
    }
    try {
      const a = submit('A');
      await waitReady();
      if (pair) {
        const b = submit('B');
        await waitReady();
        await finish(starts);
        const result = checkPair(pair.change,[a,b].map(decide),starts.map(f=>f.record));
        return {...result,elapsedMs:now()};
      }
      if (scenario!=='overlap') return await exercise(a);
      const b = submit('B');
      await waitReady();
      const first = starts.slice();
      await finish(first);
      // Submit in the next promise continuation, before validating the old receipts.
      const c = submit('C');
      const gapMs = c.arrivalMs-Math.max(...first.map(f=>f.record.endMs));
      assert(gapMs >= 0);
      await waitReady();
      const requests = [a,b].map(decide);
      await finish(starts.slice(first.length));
      requests.push(decide(c));
      assert(requests.every(req=>req.status==='passed'));
      assert.equal(active.size,0);
      for (const [i,r] of requests[0].results.entries()) {
        const peer = requests[1].results[i], late = requests[2].results[i];
        assert.equal(peer.joined,shared);
        assert.equal(peer.id===r.id,shared);
        assert(!late.joined && late.id!==r.id && late.id!==peer.id);
      }
      assert.equal(starts.length,shared ? 4 : 6);
      return {shared,executions:starts.length,gapMs,elapsedMs:now(),requests};
    } finally {
      for (const f of starts) if (f.record.endMs===undefined) f.child.kill();
      await Promise.allSettled(starts.flatMap(f=>[f.ready,f.done]));
    }
  }
  const rows = [];
  for (let i=0;i<5;i++) {
    const row = {};
    for (const shared of i%2 ? [true,false] : [false,true])
      row[shared?'joined':'independent'] = await trial(shared);
    rows.push(row);
  }
  const cases = [];
  for (const scenario of ['expiry','cancelA','cancelB','failure','interrupt','timeout',
    'nodeFirst','pythonFirst']) cases.push(await trial(true,scenario));
  const identity = [], prototype = [];
  const product = [];
  const includeProduct = process.argv[4]==='--product';
  if (includeProduct) assert(process.argv[3]);
  if (process.argv[3]) {
    for (const pair of variants({cwd,git,options,commands,versions,base,candidate,integration,
      maxAgeMs,alternate:process.argv[3]})) {
      identity.push(await trial(true,'identity',pair));
      if (includeProduct) {
        const output = product;
        const {measure} = await import('./scratch/measure-product.mjs');
        if (pair.change==='control') {
          for (let i=0;i<5;i++) {
            for (const independent of i%2 ? [true,false] : [false,true])
              output.push(await measure(pair,independent));
          }
        } else output.push(await measure(pair));
      }
    }
  }
  return {overlap:rows,cases,identity,prototype,product};
}

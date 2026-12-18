// REQ-AUTO-PROFILE-001 / REQ-AUTO-PROFILE-002
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {createGateVerifier} from '@nidarium/verify/in-flight/v1';

const manifest = '{"scripts":{"test":"untrusted text"}}';
const grant = {
  immutable:true, repository:'a'.repeat(64), base:'b'.repeat(40), candidate:'c'.repeat(40),
  integration:'d'.repeat(40), toolchain:'e'.repeat(64), environment:'f'.repeat(64),
  files:['package.json','example.py'], tools:['node','npm','python'], manifest,
  approved:{id:'mixed', gates:['node','python'], maxAgeMs:15000, policy:'1'.repeat(64),
    manifest:createHash('sha256').update(manifest).digest('hex'),
    commands:{node:['node','check.cjs'], python:['python','-I','check.py']}}
};

function fixture(other = structuredClone(grant), now) {
  const starts = [], requests = [];
  let time = 0;
  const {submit, invalidate} = createGateVerifier({
    now:now ?? (() => time),
    authorize(id) {
      requests.push(id);
      if (id === 'A') return grant;
      if (id === 'B') return other;
      return null;
    },
    launch(input) {
      const done = Promise.withResolvers();
      const job = {...input, live:true, finish(outcome) { job.live=false; done.resolve(outcome); },
        reject() { job.live=false; done.reject(new Error('host failure')); }};
      starts.push(job);
      return {isRunning:() => job.live && !job.signal.aborted, done:done.promise};
    }
  });
  return {submit, invalidate, starts, requests, tick:ms => time+=ms,
    finish:() => starts.forEach(job => job.finish('passed'))};
}

test('AC-01/05/09/12 independent authorization, trusted argv and distinct evidence', async () => {
  const f = fixture();
  const a = f.submit('A');
  assert.equal((await f.submit({approved:grant.approved})).status, 'denied');
  const b = f.submit('B');
  assert.equal(f.requests.length, 3);
  assert.deepEqual(f.starts.map(j => j.command), Object.values(grant.approved.commands));
  f.finish();
  const [x,y] = await Promise.all([a,b]);
  assert.notEqual(x.requestId,y.requestId);
  assert.deepEqual(x.binding,y.binding);
  assert.deepEqual(x.results.map(r=>r.executionId),y.results.map(r=>r.executionId));
  assert(y.results.every(r=>r.joined && r.fresh));
  assert.equal(x.status,'passed');
  assert.equal(y.status,'passed');
  assert(!JSON.stringify(y).includes('untrusted text'));
  x.binding.expected.mandatory.pop();
  assert.equal(y.binding.expected.mandatory.length,2);
});

const variants = {
  repository:g=>g.repository='2'.repeat(64), base:g=>g.base='2'.repeat(40),
  candidate:g=>g.candidate='2'.repeat(40), integration:g=>g.integration='2'.repeat(40),
  toolchain:g=>g.toolchain='2'.repeat(64), environment:g=>g.environment='2'.repeat(64),
  profile:g=>g.approved.id='other', policy:g=>g.approved.policy='2'.repeat(64),
  freshness:g=>g.approved.maxAgeMs--, executable:g=>g.approved.commands.node[0]='node-alt',
  arguments:g=>g.approved.commands.node.push('--extra')
};
for (const [name,change] of Object.entries(variants)) {
  test('AC-02/03 separate both gates on changed '+name, async () => {
    const other = structuredClone(grant);
    change(other);
    const f = fixture(other), a = f.submit('A'), b = f.submit('B');
    assert.equal(f.starts.length,4);
    f.finish();
    for (const req of await Promise.all([a,b])) {
      assert.equal(req.status,'passed');
      assert(req.results.every(r=>!r.joined));
    }
  });
}

test('AC-05/06/07/11 reject uncertain inputs before starting or joining', async () => {
  for (const change of [g=>delete g.immutable, g=>g.immutable=false, g=>delete g.environment,
    g=>delete g.toolchain, g=>delete g.approved.policy, g=>delete g.approved.maxAgeMs,
    g=>g.approved.maxAgeMs=0, g=>g.manifest+=' ', g=>g.tools.pop(),
    g=>g.approved.gates.pop(), g=>delete g.approved.commands.node, g=>g.approved.commands.node=[]]) {
    const other = structuredClone(grant);
    change(other);
    const f = fixture(other), a = f.submit('A');
    const b = await f.submit('B');
    assert.equal(b.status,'incomplete');
    assert.deepEqual(b.results,[]);
    assert.equal(f.starts.length,2);
    f.finish();
    assert.equal((await a).status,'passed');
  }
});

test('AC-04 close before promise cleanup, mixed completion and no late reuse', async () => {
  const f = fixture(), a = f.submit('A');
  f.starts[0].finish('passed');
  const b = f.submit('B');
  assert.equal(f.starts.length,3);
  f.finish();
  const c = f.submit('A');
  assert.equal(f.starts.length,5);
  f.finish();
  assert.equal((await a).status,'passed');
  assert.deepEqual((await b).results.map(r=>r.joined),[false,true]);
  assert((await c).results.every(r=>!r.joined));
});

test('AC-04 expired work is replaced and cannot remove the new flight', async () => {
  const f = fixture(), a = f.submit('A');
  f.tick(15000);
  const b = f.submit('B');
  f.starts.slice(0,2).forEach(job=>job.finish('passed'));
  assert.equal((await a).status,'expired');
  const c = f.submit('A');
  assert.equal(f.starts.length,4);
  f.finish();
  assert.equal((await b).status,'passed');
  assert((await c).results.every(r=>r.joined));
});

test('AC-04 joining at the boundary preserves the original age', async () => {
  const f = fixture(), a = f.submit('A');
  f.tick(14999);
  const b = f.submit('B');
  f.tick(1);
  f.finish();
  for (const req of await Promise.all([a,b])) {
    assert.equal(req.status,'expired');
    assert(req.results.every(r=>!r.fresh && r.age===15000));
  }
});

for (const id of ['A','B']) test('AC-10 cancel only '+id, async () => {
  const f = fixture(), controller = new AbortController();
  const pending = ['A','B'].map(key=>f.submit(key,{signal:key===id ? controller.signal : undefined}));
  controller.abort();
  assert.equal((await pending[id==='A'?0:1]).status,'cancelled');
  assert(f.starts.every(j=>!j.signal.aborted));
  f.finish();
  assert.equal((await pending[id==='A'?1:0]).status,'passed');
});

test('AC-10 stop orphaned work', async () => {
  const f = fixture(), controller = new AbortController();
  const a = f.submit('A',{signal:controller.signal});
  controller.abort();
  assert.equal((await a).status,'cancelled');
  assert(f.starts.every(j=>j.signal.aborted));
});

test('AC-06/08 failures and unknown outcomes propagate to both requests', async () => {
  for (const outcome of ['failed','interrupted','timeout','skipped','reject',undefined,true]) {
    const f = fixture(), a = f.submit('A'), b = f.submit('B');
    f.starts[0].finish('passed');
    if (outcome==='reject') f.starts[1].reject();
    else f.starts[1].finish(outcome);
    for (const req of await Promise.all([a,b])) {
      assert.notEqual(req.status,'passed');
      assert.equal(req.results[0].outcome,'passed');
      assert.notEqual(req.results[1].outcome,'passed');
    }
  }
});

test('AC-08 bound a nonresponsive gate and signal cancellation',async()=>{
  const other = structuredClone(grant);
  other.approved.maxAgeMs=15;
  const f = fixture(other);
  assert.equal((await f.submit('B')).status,'timeout');
  assert(f.starts.every(j=>j.signal.aborted));
});

test('AC-06 Python-only approved profile runs exactly one gate',async()=>{
  const other = structuredClone(grant);
  other.files=['only.py'];
  other.tools=['python'];
  other.approved.gates=['python'];
  delete other.approved.commands.node;
  const f = fixture(other), b = f.submit('B');
  assert.deepEqual(f.starts.map(j=>j.gate),['python']);
  f.finish();
  assert.equal((await b).status,'passed');
});

test('AC-10 synchronous cancellation cannot leak the last subscriber’s work',async()=>{
  const f = fixture(), controller = new AbortController();
  const a = f.submit('A',{signal:controller.signal});
  controller.abort();
  const b = f.submit('B');
  assert.equal(f.starts.length,4);
  f.finish();
  assert.equal((await a).status,'cancelled');
  assert.equal((await b).status,'passed');
});

test('AC-07 snapshot isolation when caller mutates its object after submission',async()=>{
  const other = structuredClone(grant);
  const f = fixture(other);
  const a = f.submit('B');
  other.approved.commands.node.push('replacement');
  other.candidate='3'.repeat(40);
  const b = f.submit('B');
  assert.equal(f.starts.length,4);
  assert.deepEqual(f.starts[0].command,grant.approved.commands.node);
  f.finish();
  assert.equal((await a).binding.candidate,grant.candidate);
  assert.equal((await b).binding.candidate,other.candidate);
});

test('AC-09/10 a cancelled owner cannot mutate another request’s pending evidence', async () => {
  const f = fixture(), controller = new AbortController();
  const a = f.submit('A',{signal:controller.signal}), b = f.submit('B');
  controller.abort();
  const cancelled = await a;
  cancelled.binding.expected.mandatory.length = 0;
  f.finish();
  const survivor = await b;
  assert.equal(survivor.status,'passed');
  assert.deepEqual(survivor.binding.expected.mandatory,['node','python']);
});

test('AC-06/11 a missing live handle cannot pass', async () => {
  const verifier = createGateVerifier({authorize:()=>grant,launch:()=>({done:Promise.resolve('passed')})});
  const request = await verifier.submit('A');
  assert.equal(request.status,'incomplete');
  assert(request.results.every(r=>r.outcome==='incomplete'));
});
test('AC-07 invalidate all subscribers and allow only fresh executions afterward', async () => {
  const f = fixture(), a = f.submit('A'), b = f.submit('B');
  f.starts[0].finish('passed');
  await Promise.resolve();
  f.invalidate();
  assert(f.starts[1].signal.aborted);
  const c = f.submit('A');
  assert.equal(f.starts.length,4);
  f.finish();
  for (const result of await Promise.all([a,b])) {
    assert.equal(result.status,'invalid');
    assert(result.results.every(r=>r.outcome==='invalid' && !r.fresh));
  }
  assert.equal((await c).status,'passed');
});

test('AC-07 invalidation wins even between completion and decision', async () => {
  const f = fixture(), a = f.submit('A');
  f.finish();
  await Promise.resolve();
  f.invalidate();
  assert.equal((await a).status,'invalid');
});

test('AC-04/11 clock rollback after completion cannot restore freshness', async () => {
  const f = fixture(), a = f.submit('A');
  f.tick(15001);
  f.finish();
  await Promise.resolve();
  f.tick(-15000);
  const result = await a;
  assert.equal(result.status,'incomplete');
  assert(result.results.every(r=>!r.fresh));
});

test('AC-11 a bad clock produces incomplete evidence without starting a gate', async () => {
  for (const now of [()=>NaN, ()=>Infinity, ()=>{ throw new Error('clock unavailable'); }]) {
    const verifier = createGateVerifier({authorize:()=>grant,now,launch:()=>assert.fail('unexpected launch')});
    const receipt = await verifier.submit('A');
    assert.equal(receipt.status,'incomplete');
    assert.deepEqual(receipt.results,[]);
  }
});

test('AC-09/11 uncertain liveness forces independent execution with full evidence', async () => {
  const verifier = createGateVerifier({
    authorize:()=>grant,
    launch:()=>({isRunning(){ throw new Error('unknown'); },done:Promise.resolve('passed')})
  });
  const [a,b] = await Promise.all([verifier.submit('A'),verifier.submit('B')]);
  for (const result of [a,b]) {
    assert.equal(result.status,'passed');
    assert.deepEqual(result.results.map(r=>r.gate),['node','python']);
    assert(result.results.every(r=>!r.joined));
  }
});

test('AC-05/12 extra mandatory gate cannot be silently dropped', async () => {
  const other = structuredClone(grant);
  other.approved.gates.push('release');
  other.approved.commands.release=['review'];
  const f = fixture(other);
  assert.equal((await f.submit('B')).status,'incomplete');
  assert.equal(f.starts.length,0);
});

test('REQ-AUTO-PROFILE-002 AC-04/07: a new launch cannot recycle a prior completion', async () => {
  const completions = new Map();
  let starts = 0;
  const verifier = createGateVerifier({
    authorize:() => grant,
    launch({gate}) {
      starts++;
      if (!completions.has(gate)) completions.set(gate, Promise.resolve('passed'));
      return {isRunning:() => false, done:completions.get(gate)};
    }
  });
  assert.equal((await verifier.submit('first')).status, 'passed');
  verifier.invalidate();
  const repeat = await verifier.submit('second');
  assert.equal(starts, 4);
  assert.equal(repeat.status, 'incomplete');
  assert.deepEqual(repeat.results.map(r => r.outcome), ['incomplete','incomplete']);
  completions.clear();
  assert.equal((await verifier.submit('fresh')).status, 'passed');
});

test('REQ-AUTO-PROFILE-002 AC-06/09: one promise cannot satisfy two mandatory gates', async () => {
  const completion = Promise.withResolvers();
  const signals = [];
  const verifier = createGateVerifier({
    authorize:() => grant,
    launch({signal}) {
      signals.push(signal);
      return {isRunning:() => false, done:completion.promise};
    }
  });
  const pending = verifier.submit('mixed');
  completion.resolve('passed');
  const receipt = await pending;
  assert.equal(receipt.status, 'incomplete');
  assert.deepEqual(receipt.results.map(r => [r.gate,r.outcome]), [['node','passed'],['python','incomplete']]);
  assert.deepEqual(signals.map(signal => signal.aborted), [false,true]);
});

function notStarted(gate) {
  return {gate, executionId:null, joined:false, start:null, attached:null, end:null,
    age:null, fresh:false, executionOutcome:null, outcome:'not-started'};
}

for (const status of ['cancelled','invalid','incomplete']) {
  test('REQ-AUTO-PROFILE-002 AC-09: account for unstarted gates after '+status+' launch', async () => {
    const controller = new AbortController();
    const starts = [];
    let time = 0;
    const verifier = createGateVerifier({
      authorize:() => grant, now:() => time,
      launch(input) {
        starts.push(input);
        if (status === 'cancelled') controller.abort();
        if (status === 'invalid') verifier.invalidate();
        if (status === 'incomplete') time = NaN;
        return {isRunning:() => false, done:Promise.resolve('passed')};
      }
    });
    const receipt = await verifier.submit('mixed', {signal:controller.signal});
    assert.equal(receipt.status,status);
    assert.deepEqual(starts.map(s => s.gate),['node']);
    assert.equal(receipt.results[0].executionId,starts[0].executionId);
    assert.equal(receipt.results[0].outcome,status);
    assert.deepEqual(receipt.results[1],notStarted('python'));
    assert.deepEqual(receipt.results.map(r => r.gate),receipt.binding.expected.mandatory);
    assert(starts[0].signal.aborted);
  });
}

for (const live of [true,false]) {
  test('REQ-AUTO-PROFILE-002 AC-09/10: cancellation during liveness check with live='+live, async () => {
    const controller = new AbortController();
    const starts = [];
    const verifier = createGateVerifier({
      authorize:() => grant,
      launch({signal}) {
        const done = Promise.withResolvers();
        starts.push({signal,done});
        return {done:done.promise, isRunning() { controller.abort(); return live; }};
      }
    });
    const owner = verifier.submit('owner');
    const cancelled = await verifier.submit('other', {signal:controller.signal});
    for (const start of starts) start.done.resolve('passed');
    assert.equal((await owner).status,'passed');
    assert.equal(starts.length,2);
    assert(starts.every(s => !s.signal.aborted));
    assert.equal(cancelled.status,'cancelled');
    assert.deepEqual(cancelled.results,[notStarted('node'),notStarted('python')]);
  });
}

test('REQ-AUTO-PROFILE-001 / AC-05/06: ambiguous paths cannot join a Python-only run', async () => {
  const good = structuredClone(grant);
  good.files = ['app.py'];
  good.approved.gates = ['python'];
  delete good.approved.commands.node;
  delete good.approved.manifest;
  delete good.manifest;
  const f = fixture(good);
  const first = f.submit('B');
  good.files.push('./package.json');
  const second = f.submit('B');
  f.finish();
  assert.equal((await first).status,'passed');
  const refused = await second;
  assert.equal(refused.status,'incomplete');
  assert.deepEqual(refused.results,[]);
  assert.equal(f.starts.length,1);
});

for (const first of ['failed', 'interrupted', 'timeout']) {
  test('REQ-AUTO-PROFILE-002 AC-08/09/10 cancellation preserves earlier ' + first, async () => {
    const f = fixture(), controller = new AbortController();
    const owner = f.submit('A');
    const joined = f.submit('B', {signal:controller.signal});
    assert.equal(f.starts.length, 2);
    f.tick(5);
    f.starts[0].finish(first);
    await Promise.resolve();
    controller.abort();
    assert.equal(f.starts[1].signal.aborted, false);
    // Finish while the cancelled request's continuation is still queued.
    f.tick(3);
    f.starts[1].finish('passed');
    const [survivor, cancelled] = await Promise.all([owner, joined]);
    assert.equal(survivor.status, first);
    assert.equal(cancelled.status, 'cancelled');
    assert.deepEqual(cancelled.results.map(r => r.outcome), ['cancelled', 'cancelled']);
    assert.deepEqual(cancelled.results.map(r => r.end), [5, null]);
    assert.deepEqual(cancelled.results.map(r => r.executionOutcome), [first, null]);
    assert.deepEqual(survivor.results.map(r => r.executionOutcome), [first, 'passed']);
    assert.deepEqual(survivor.results.map(r => r.end), [5, 8]);
    assert.deepEqual(cancelled.results.map(r => r.executionId), survivor.results.map(r => r.executionId));
  });
}

test('REQ-AUTO-PROFILE-002 AC-07/09 revocation retains observed failure without eligibility', async () => {
  const f = fixture(), a = f.submit('A'), b = f.submit('B');
  f.starts[0].reject();
  await Promise.resolve();
  f.invalidate();
  for (const receipt of await Promise.all([a, b])) {
    assert.equal(receipt.status, 'invalid');
    assert(receipt.results.every(r => !r.fresh && r.outcome === 'invalid'));
    assert.deepEqual(receipt.results.map(r => r.executionOutcome), ['failed', 'invalid']);
  }
});

test('REQ-AUTO-PROFILE-002 AC-04/09 a completed pass can expire before decision', async () => {
  const f = fixture(), request = f.submit('A');
  f.starts[0].finish('passed');
  await Promise.resolve();
  f.tick(grant.approved.maxAgeMs);
  f.starts[1].finish('passed');
  const receipt = await request;
  assert.equal(receipt.status, 'expired');
  assert(receipt.results.every(r => r.outcome === 'expired' && !r.fresh));
  assert.deepEqual(receipt.results.map(r => r.executionOutcome), ['passed', 'passed']);
});

test('REQ-AUTO-PROFILE-002 AC-10 cancellation during the final time read affects only that subscriber', async () => {
  const controller = new AbortController();
  let deciding = false;
  const f = fixture(grant, () => {
    if (deciding) controller.abort();
    return 0;
  });
  const a = f.submit('A', {signal:controller.signal}), b = f.submit('B');
  f.finish();
  await Promise.resolve();
  deciding = true;
  const [cancelled, survivor] = await Promise.all([a,b]);
  assert.equal(cancelled.status, 'cancelled');
  assert(cancelled.results.every(r => r.outcome === 'cancelled' && r.executionOutcome === 'passed'));
  assert.equal(survivor.status, 'passed');
  assert.equal(f.starts.length, 2);
});

test('REQ-AUTO-PROFILE-002 AC-04/11 nested clock failure cannot be undone by the outer sample', async () => {
  let deciding = false, nested, inside = false;
  const f = fixture(grant, () => {
    if (!deciding) return 0;
    if (inside) return NaN;
    inside = true;
    nested = f.submit('B');
    inside = false;
    return 1;
  });
  const a = f.submit('A');
  f.finish();
  await Promise.resolve();
  deciding = true;
  const result = await a;
  deciding = false;
  assert.equal((await nested).status, 'incomplete');
  assert.equal(result.status, 'incomplete');
  assert(result.results.every(r => !r.fresh && r.age === null));
  assert.equal((await f.submit('B')).status, 'incomplete');
  assert.equal(f.starts.length, 2);
});

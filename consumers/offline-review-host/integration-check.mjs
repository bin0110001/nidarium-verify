import {simulatedOperator} from './witness-fixture.mjs';
import {cpSync,mkdtempSync} from 'node:fs';
import {fixtureRegistry} from './registry-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {createOfflineHost} from './host.mjs';
import {createLedger,hash} from './ledger.mjs';
import {disposable} from './disposable.mjs';

const {NIDARIUM_ROOT,AGENTS_ROOT,CURRENCY_FILE} = process.env;
const load = (...parts)=>import(pathToFileURL(join(...parts)));
const pg = createRequire(join(NIDARIUM_ROOT,'package.json'))('pg');
const {createLocalIdentity} = await load(NIDARIUM_ROOT,'src/local-identity.js');
const agents = await load(AGENTS_ROOT,'src/host/offline-review.mjs');
const {loadGatePair} = await load(AGENTS_ROOT,'src/host/pinned-verify.mjs');
const verify = loadGatePair();
assert.equal(hash(readFileSync(CURRENCY_FILE)),'897de1d2dcc696beb12c65a6a06e6d1bce2a1fb23310e6b5d7a4f78934ea01d2');
const {createReviewCurrency} = await load(CURRENCY_FILE);
process.env.PYTHONDONTWRITEBYTECODE='1';

test('REQ-OFFLINE-REVIEW-001/002 REQ-AW-VERIFY REQ-AUTO-INDEPENDENCE-001 REQ-AW-REVIEW',async t=>{
  const {owner,root,directory,setup}=await disposable(t,pg);
  const pool=await setup(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
  const principals={author:'writer',reviewer:'independent',verifier:'checks'};
  const tokens={};
  let clock=Date.now(), boundary=true, allow=true, behavior='pass';
  await owner.query('CREATE TABLE principals(kind text,id text,value jsonb, PRIMARY KEY(kind,id)); GRANT SELECT ON principals TO review_host');
  for(const [role,id] of Object.entries(principals)){
    tokens[role]=randomBytes(32).toString('base64url');
    await owner.query('INSERT INTO principals VALUES ($1,$2,$3),($4,$5,$6)',
      ['identity-service-key',hash(tokens[role]),{principalId:id,generation:1},
       'identity-service',id,{id,type:'service',enabled:true,credentialActive:true,
        credentialGeneration:1,credentialExpiresAt:clock+600000}]);
  }
  const identity=createLocalIdentity({persistence:{change(){throw Error('transaction required')}},
    sessionLifetimeMs:60000,now:()=>clock});
  const operator=simulatedOperator(root,'test-only');
  const ledger=(guard=operator.client(),dir=directory)=>createLedger(pool,dir,guard);
  let transaction=ledger();
  function recover() {
    operator.reconcile();
    transaction=ledger();
  }
  const pins={projectId:'p',repositoryId:'fixture/local',base:'a'.repeat(40),candidate:'b'.repeat(40),
    candidateTree:'c'.repeat(40),integration:'d'.repeat(40),integrationTree:'c'.repeat(40),
    revision:'e'.repeat(40),plan:hash('scope + db'),generation:'1',writer:principals.author};
  const policy={policy:pins.plan,runner:'node',environment:'offline',selected:['scope'],
    mandatory:['db'],requiredCases:{scope:['inventory'],db:['event']}};
  let exportRef=null,worker='worker',observations=0;
  const resolve=()=>({exportRef,worker,pins,principals,assignment:'test-only',ttlMs:60000,
    context:{repository:pins.repositoryId,base:pins.base,head:pins.candidate,
      candidate:pins.candidateTree,integration:pins.integrationTree},
    policies:{candidate:policy,integration:policy},selection:{selected_count:2,total_count:2}});
  const replay={stateDir:join(root,'state'),scriptFile:join(root,'script.json')};
  writeFileSync(replay.scriptFile,JSON.stringify({
    analyst:{tools:[{name:'read_evidence',args:{}}],text:{summary:'Two candidate checks passed.',
      recommendation:'pass_within_scope',limitations:[],observations:[{statement:'Two candidate checks passed.',
        source:{run:'candidate',field:'execution.totals.passed',value:2}}]}},
    reviewer:{tools:[{name:'check_findings',args:{}}],text:{verdict:'accepted',
      unsupported:[],recommendation:'pass_within_scope',notes:[]}}}));
  let pause,readCount=0,authorized=true,invocations=0;
  const previous={};
  async function observe(role,binding,attemptId){
    observations++;
    if(pause) await pause(role,binding,attemptId);
    if (behavior==='withdraw' && role==='integration') authorized=false;
    const runs=['scope','db'].map((suite,i)=>{
      const failed=behavior==='fail' && role==='integration' && i===1;
      return {suite,complete:true,exit:Number(failed),counts:{tests:1,pass:+!failed,fail:+failed,skipped:0,cancelled:0},
        cases:[{id:i?'event':'inventory',status:failed?'failed':'passed'}]};
    });
    if(behavior==='missing')runs.pop();
    if(behavior==='conflict')runs.push(runs[1]);
    if(behavior==='getter')Object.defineProperty(runs[0],'exit',{get(){readCount++;return 0}});
    if (behavior==='stale') return previous[role];
    const proof={schema:'nidarium-verify-gates/v1',binding,runs};
    if (behavior==='pass') previous[role]=proof;
    return proof;
  }
  function host(){
    return createOfflineHost({transaction,resolve,verify,createReviewCurrency,observe,
      agents:{...agents, bindOfflineReview(input){
        const session=agents.bindOfflineReview(input);
        return {...session,review(options){invocations++;return session.review(options)}};
      }},
      admitted:()=>authorized,credential:role=>tokens[role],isolated:()=>boundary,now:()=>clock,
      identity:{authenticateServiceInTransaction:(db,token)=>identity.authenticateServiceInTransaction({
        get:async(kind,id)=>(await db.query('SELECT value FROM principals WHERE kind=$1 AND id=$2',[kind,id])).rows[0]
      },token)},
      approval:(_db,binding)=>allow?{binding,row:{id:'change',repo:pins.repositoryId,revision:pins.revision,
        base:pins.base,approval:binding.attempt,approvalVersion:pins.generation,approved:true}}:null});
  }
  const run=()=>host().run(replay);
  const status=async id=>(await host().consume(id)).status;
  const blocked=async()=>assert.equal((await run()).status,'hold');
  await t.test('REQ-OFFLINE-REVIEW-003 permissive assignment alone cannot admit or start work',async()=>{
    await blocked();
    exportRef='0'.repeat(64);
    await blocked();
    assert.equal(observations,0);
  });
  const {as,rotate,issue,confirm}=await fixtureRegistry(owner);
  async function install(epoch,patch,signer) {
    exportRef=await issue(epoch,patch,signer);
    await confirm(exportRef);
  }
  await t.test('exporter reads only, custodian appends only and host cannot edit authority',async()=>{
    for(const sql of ['UPDATE registry SET version=3','SELECT * FROM review_receipts',
      'SELECT * FROM principals','INSERT INTO exports DEFAULT VALUES'])
      await assert.rejects(as('registry_reader',sql),{code:'42501'});
    for(const sql of ['DELETE FROM exports','UPDATE exports SET body=NULL','TRUNCATE exports',
      'INSERT INTO review_receipts DEFAULT VALUES'])
      await assert.rejects(as('receipt_writer',sql),{code:'42501'});
    for(const sql of ['UPDATE registry SET version=2','DELETE FROM retired','INSERT INTO exports DEFAULT VALUES',
      'UPDATE issuer SET exporter=NULL','DELETE FROM confirmed'])
      await assert.rejects(pool.query(sql),{code:'42501'});
  });
  await t.test('missing authority and exporter conflicts with any participating principal',async()=>{
    await blocked();
    for(const [i,exporter] of ['writer','INDEPENDENT','checks','worker'].entries()) {
      await rotate(i+1,exporter);
      await install(i+1,{exporter});
      await blocked();
    }
    assert.equal(observations,0);
  });
  await rotate(5);
  await t.test('wrong target, stale version, forged signature and conflicting confirmation',async()=>{
    for(const patch of [{project:'other'},{repository:'unrelated'},{version:999},{extra:true}]) {
      await install(5,patch);await blocked();
    }
    await install(5,{},1);await blocked();
    exportRef=await issue(5);
    await assert.rejects(issue(5),{code:'23505'});
    await blocked();
    await confirm(null);await blocked();
    await confirm(exportRef);
    await owner.query('INSERT INTO confirmed SELECT * FROM confirmed');
    await blocked();
    await confirm(exportRef);
    worker=null;await blocked();worker='worker';
    authorized=false;await blocked();authorized=true;
    assert.equal(observations,0);
  });
  await t.test('restricted writer cannot modify or delete receipts',async()=>{
    for(const query of ['DELETE FROM review_receipts','UPDATE review_receipts SET seq=0','TRUNCATE review_receipts'])
      await assert.rejects(pool.query(query),{code:'42501'});
  });
  await t.test('unproven isolation, wrong token, author conflict and expired credentials',async()=>{
    boundary=false;await blocked();boundary=true;
    const token=tokens.reviewer;tokens.reviewer=tokens.author;await blocked();tokens.reviewer=token;
    principals.reviewer=principals.author;await blocked();principals.reviewer='independent';
    clock+=600000;await blocked();clock-=600000;
  });
  await t.test('missing, conflicting and non-portable observations',async()=>{
    for(behavior of ['missing','conflict','getter'])await blocked();
    assert.equal(readCount,0);
    behavior='pass';
  });
  await t.test('withdrawal during final observation prevents review invocation',async()=>{
    behavior='withdraw';await blocked();authorized=true;behavior='pass';
    assert.equal(invocations,0);
    assert.equal((await owner.query("SELECT count(*) FROM review_receipts WHERE original::jsonb->>'type'='approval'")).rows[0].count,'0');
  });
  const first=await run();
  assert.equal(first.status,'recorded');
  const firstEvents=(await owner.query('SELECT original,digest FROM review_receipts ORDER BY seq')).rows
    .map(row=>({...JSON.parse(row.original),digest:row.digest})).filter(event=>event.attempt===first.attempt);
  const firstStart=firstEvents.find(event=>event.type==='revocation'&&event.reason==='admitted');
  const firstPasses=firstEvents.filter(event=>event.type==='pass');
  const firstApproval=firstEvents.find(event=>event.type==='approval');
  assert.ok(firstStart && firstPasses.length===2 && firstApproval);
  assert.ok(firstPasses.every(event=>event.after===firstStart.digest));
  assert.equal(firstApproval.after,firstStart.digest);
  assert.deepEqual(firstApproval.receipts,firstPasses.map(event=>event.digest));
  await t.test('Agents replay, Verify pair and currency projection across host reconstruction',async()=>{
    assert.equal(await status(first.attempt),'advisory');
    assert.equal(await status('other'),'hold');
  });
  await t.test('mandatory start suspends advice before late integration failure',async()=>{
    behavior='fail';
    let during;
    pause=async()=>{during=await status(first.attempt);pause=null};
    await blocked();
    assert.equal(during,'hold');
    assert.equal(await status(first.attempt),'hold');
    const records=(await owner.query('SELECT original FROM review_receipts')).rows.map(r=>r.original);
    assert(records.some(r=>r.includes('failed-case')));
    assert(!Object.values(tokens).some(token=>records.join('').includes(token)));
    behavior='pass';
  });
  await t.test('stale retry and overlapping captures cannot restore success',async()=>{
    behavior='stale';await blocked();behavior='pass';
    assert.equal(await status(first.attempt),'hold');
    let competing;
    pause=async()=>{pause=null;competing=await run()};
    await blocked();
    assert.equal(competing.status,'hold');
    assert.equal(invocations,1);
  });
  await t.test('new pair restores eligibility, expiry invalidates permanently',async()=>{
    const fresh=await run();
    assert.equal(await status(fresh.attempt),'advisory');
    clock+=60000;assert.equal(await status(fresh.attempt),'hold');clock-=60000;
    assert.equal(await status(fresh.attempt),'hold');
  });
  await t.test('approval withdrawal, moved base and credential rotation',async()=>{
    const a=await run();
    assert.equal(a.status,'recorded');
    let invoked=0;
    const notify=()=>{invoked++};
    assert.equal((await host().consume(a.attempt,notify)).status,'advisory');
    allow=false;
    assert.equal((await host().consume(a.attempt,notify)).status,'hold');
    assert.equal(invoked,1);
    allow=true;
    const b=await run();
    assert.equal(b.status,'recorded');
    pins.base='f'.repeat(40);assert.equal(await status(b.attempt),'hold');pins.base='a'.repeat(40);
    const c=await run();
    assert.equal(c.status,'recorded');
    await owner.query("UPDATE principals SET value=value || '{\"credentialGeneration\":2}' WHERE id='checks'");
    assert.equal(await status(c.attempt),'hold');
    await owner.query("UPDATE principals SET value=value || '{\"credentialGeneration\":1}' WHERE id='checks'");
  });
  await t.test('registry version withdrawal before advice permanently retires the attempt',async()=>{
    const attempt=(await run()).attempt;
    assert.equal(await status(attempt),'advisory');
    await owner.query('UPDATE registry SET version=2');
    let calls=0;
    assert.equal((await host().consume(attempt,()=>calls++)).status,'hold');
    assert.equal(calls,0);
    await blocked();
    await install(5);
    assert.equal(await status(attempt),'hold');
  });
  await t.test('immediate credential cutover and persistent revocation across reconstruction',async()=>{
    const attempt=(await run()).attempt;
    assert.equal(await status(attempt),'advisory');
    await rotate(6);
    assert.equal(await status(attempt),'hold');
    await blocked();
    await install(6);
    const fresh=(await run()).attempt;
    assert.equal(await status(fresh),'advisory');
    await owner.query('INSERT INTO retired VALUES (6)');
    assert.equal(await status(fresh),'hold');
    await blocked();
    await rotate(7);await install(7);
    assert.equal(await status(fresh),'hold');
    assert.equal(await status((await run()).attempt),'advisory');
  });
  await t.test('authority outage revokes saved advice even after source restoration',async()=>{
    const attempt=(await run()).attempt;
    assert.equal(await status(attempt),'advisory');
    await owner.query('REVOKE SELECT ON review_registry.confirmation FROM review_host');
    assert.equal(await status(attempt),'hold');
    await owner.query('GRANT SELECT ON review_registry.confirmation TO review_host');
    assert.equal(await status(attempt),'hold');
  });
  // REQ-OFFLINE-REVIEW-004. All destructive fault injection targets only
  // this test's disposable cluster and copies of its temporary checkpoints.
  const reconstruct=()=>{transaction=ledger()};
  const records=async()=> (await owner.query('SELECT * FROM review_receipts ORDER BY seq')).rows;
  const snapshot=()=>{
    const path=mkdtempSync(join(root,'snapshot-'));
    cpSync(directory,path,{recursive:true});
    return path;
  };
  const restore=async rows=>{
    await owner.query('TRUNCATE review_receipts');
    for(const row of rows) await owner.query('INSERT INTO review_receipts VALUES($1,$2,$3,$4)',
      [row.seq,row.previous,row.original,row.digest]);
  };
  let calls=0;
  const advise=id=>host().consume(id,()=>{calls++});
  async function unavailable(id) {
    const count=calls;
    await assert.rejects(advise(id));
    assert.equal(calls,count);
  }
  await t.test('mandatory external guard, exact scope and interrupted checkpoint',async()=>{
    assert.throws(()=>createLedger(pool,directory),/unavailable/);
    assert.throws(()=>createOfflineHost({transaction:async()=>{}}),/unavailable/);
    const guard=operator.client();
    guard.scope.assignment='other';
    await assert.rejects(ledger(guard)(()=>assert.fail()),/unavailable/);
    recover();
    const before=await records();
    await assert.rejects(ledger(operator.client(),snapshot())(async tx=>{
      await tx.append({type:'revocation',attempt:'fault'});
      throw Error('interrupted');
    }),/interrupted/);
    assert.deepEqual(await records(),before);
    reconstruct();
    await unavailable('fault');
    recover();
  });
  await t.test('failed withdrawal remains quarantined after permission and input restoration',async()=>{
    const old=(await run()).attempt;
    assert.equal(await status(old),'advisory');
    const before=await records();
    await owner.query('REVOKE INSERT ON review_receipts FROM review_host');
    authorized=false;
    try { await unavailable(old); }
    finally { await owner.query('GRANT INSERT ON review_receipts TO review_host'); }
    authorized=true;
    assert.deepEqual(await records(),before);
    assert.ok(operator.read().pending);
    reconstruct();
    await unavailable(old);
    await assert.rejects(run());
    recover();
    assert.equal(await status(old),'hold');
    const fresh=(await run()).attempt;
    assert.notEqual(old,fresh);
    assert.equal(await status(fresh),'advisory');
  });
  await t.test('witness unavailable or replayed signature cannot restore current advice',async()=>{
    const old=(await run()).attempt;
    const original=operator.client();
    let replayed;
    transaction=ledger({...original,request(message){
      const phase=JSON.parse(message).phase;
      if(phase==='begin') replayed=original.request(message);
      if(phase==='finish') return original.request(message);
      return replayed;
    }});
    await unavailable(old);
    reconstruct();
    await unavailable(old);
    recover();
    assert.equal(await status(old),'hold');
    const active=(await run()).attempt;
    assert.equal(await status(active),'advisory');
    transaction=ledger({...operator.client(),request(){throw Error('offline')}});
    await unavailable(active);
    reconstruct();
    await unavailable(active);
    recover();
    assert.equal(await status(active),'hold');
  });
  await t.test('missing quarantine storage latches the independent witness',async()=>{
    const id=(await run()).attempt;
    assert.equal(await status(id),'advisory');
    transaction=ledger({...operator.client(),quarantine:join(root,'missing')});
    await unavailable(id);
    assert.equal(operator.read().blocked,true);
    reconstruct();
    await unavailable(id);
    recover();
    assert.equal(await status(id),'hold');
  });
  await t.test('rollback of both stores cannot revive an older positive decision',async()=>{
    const old=(await run()).attempt;
    assert.equal(await status(old),'advisory');
    const early=await records(),checkpoints=snapshot();
    behavior='fail';await blocked();behavior='pass';
    assert.equal(await status(old),'hold');
    const latest=await records(),head=operator.read().head;
    assert.equal(head.sequence,latest.length);
    assert.ok(early.length<head.sequence);
    await restore(early);
    transaction=ledger(operator.client(),checkpoints);
    await unavailable(old);
    assert.deepEqual(operator.read().head,head);
    await restore(latest);
    reconstruct();
    await unavailable(old);
    recover();
    assert.equal(await status(old),'hold');
    const fresh=(await run()).attempt;
    assert.equal(await status(fresh),'advisory');
    assert.equal(await status(old),'hold');
  });
  await t.test('barrier between admitted start and a pass holds before approval',async()=>{
    const before=(await records()).length;
    let attempt,barrierDigest;
    pause=async(_role,_binding,attemptId)=>{
      pause=null;
      attempt=attemptId;
      const barrier=await transaction(tx=>tx.append({type:'revocation',attempt,reason:'withdrawn'}));
      barrierDigest=barrier.digest;
    };
    const result=await run();
    assert.equal(result.status,'hold');
    assert.ok(attempt && barrierDigest);
    const after=await records();
    assert.equal(after.length,before+4);
    const events=after.map(row=>({...JSON.parse(row.original),digest:row.digest}));
    const own=events.filter(event=>event.attempt===attempt);
    assert.equal(own.some(event=>event.type==='pass'||event.type==='approval'),false);
    assert.equal(own.at(-1).type,'failure');
    assert.ok(own.some(event=>event.digest===barrierDigest&&event.type==='revocation'&&event.reason==='withdrawn'));
  });
  await t.test('revocation during observation blocks Agents before invocation',async()=>{
    const before=invocations;
    pause=async()=>{pause=null;await owner.query('INSERT INTO retired VALUES (7)')};
    await blocked();
    assert.equal(invocations,before);
  });
  await t.test('missing, mixed, stale and conflicting start bindings hold',async()=>{
    const appendOne=event=>transaction(tx=>tx.append(event));
    const prior=(await owner.query('SELECT original,digest FROM review_receipts ORDER BY seq')).rows
      .map(row=>({...JSON.parse(row.original),digest:row.digest}));
    const oldDigest=[...prior].reverse().find(event=>event.type==='revocation'&&event.reason==='admitted')?.digest;
    assert.ok(oldDigest);
    let serial=0;
    async function holdWith(name,tweak={}){
      const attempt='binding-'+(++serial);
      const start=await appendOne({type:'revocation',attempt,reason:'admitted',at:clock,
        authority:{snapshot:{pins,principals}}});
      if(tweak.between) await appendOne(typeof tweak.between==='function'
        ? tweak.between({attempt,start}) : tweak.between);
      const a={type:'pass',attempt,phase:'candidate',pins,principal:principals.verifier,proof:{},after:start.digest};
      const b={type:'pass',attempt,phase:'integration',pins,principal:principals.verifier,proof:{},after:start.digest};
      tweak.a?.(a);
      tweak.b?.(b);
      const aEvent=await appendOne(a);
      const bEvent=await appendOne(b);
      const approval={type:'approval',attempt,pins,reviewer:principals.reviewer,after:start.digest,
        receipts:[aEvent.digest,bEvent.digest],row:{},advice:{},bundle:''};
      tweak.approval?.(approval);
      await appendOne(approval);
      assert.equal((await host().consume(attempt)).status,'hold',name);
    }
    await holdWith('missing pass binding',{a:event=>{delete event.after}});
    await holdWith('missing approval binding',{approval:event=>{delete event.after}});
    await holdWith('mixed pass binding',{b:event=>{event.after='1'.repeat(64)}});
    await holdWith('previous start binding',{b:event=>{event.after=oldDigest}});
    await holdWith('conflicting approval binding',{approval:event=>{event.after='2'.repeat(64)}});
    await holdWith('wrong receipt order',{approval:event=>{event.receipts.reverse()}});
    await holdWith('missing receipts',{approval:event=>{delete event.receipts}});
    await holdWith('mismatched pass pins',{a:event=>{event.pins={...event.pins,plan:'0'.repeat(64)}}});
    await holdWith('mismatched approval pins',{approval:event=>{event.pins={...event.pins,generation:'2'}}});
    await holdWith('wrong pass principal',{a:event=>{event.principal='other'}});
    await holdWith('self approval',{approval:event=>{event.reviewer=pins.writer}});
    await holdWith('wrong phase order',{a:event=>{event.phase='integration'}});
    await holdWith('stale start digest',{a:event=>{event.after=oldDigest},
      b:event=>{event.after=oldDigest},approval:event=>{event.after=oldDigest}});
    await holdWith('barrier between admitted start and pass',{between:({attempt})=>
      ({type:'revocation',attempt,reason:'withdrawn'})});
  });
  await t.test('external checkpoint detects database rollback',async()=>{
    await owner.query("DELETE FROM review_receipts WHERE seq > (SELECT seq FROM review_receipts WHERE original::jsonb->>'type'='approval' ORDER BY seq LIMIT 1)");
    await assert.rejects(host().consume(first.attempt),/unavailable/);
  });
});

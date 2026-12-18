import {fork,execFileSync} from 'node:child_process';
import {generateKeyPairSync,sign} from 'node:crypto';
import {readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const repo=fileURLToPath(new URL('../',import.meta.url));
const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8'}).trim();
const commit=git('rev-parse','HEAD');

assert.equal(git('status','--porcelain'),'');
import {simulatedOperator} from '../witness-fixture.mjs';
import {cpSync,mkdtempSync} from 'node:fs';
import {fixtureRegistry} from '../registry-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {createOfflineHost} from '../host.mjs';
import {createLedger,hash} from '../ledger.mjs';
import {disposable} from '../disposable.mjs';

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
  const pool=await setup(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));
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
  async function observe(role,binding){
    observations++;
    if(pause) await pause();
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

  const source=await fixtureRegistry(owner);
  await source.rotate(1);exportRef=await source.issue(1);await source.confirm(exportRef);
  const {attempt,status:initial}=await run();
  assert.equal(initial,'recorded');
  assert.equal(await status(attempt),'advisory');
  const baseline=operator.read();
  assert.equal(baseline.head.sequence,5);
  const output={commit,baseline:baseline.head,rows:[]};
  const {host:addr,port,user,password,database}=pool.options;
  const db={host:addr,port,user,password,database,ssl:false};
  for(const cut of [null,'before-intent','quarantine-before','quarantine-after',
    'intent-created','intent-partial','intent-synced','begin-before','begin-after',
    'checkpoint-partial','checkpoint-synced','before-commit','after-commit',
    'finish-before','finish-after','completion-created','completion-partial','completion-synced',
    'check-before','check-after','callback']){
    // Each trial starts at the independently observed baseline in a fresh copy.
    await owner.query('DELETE FROM public.review_receipts WHERE seq>5');
    const dir=mkdtempSync(join(root,'trial-'));
    cpSync(directory,dir,{recursive:true});
    const quarantine=mkdtempSync(join(root,'q-'));
    const {publicKey,privateKey}=generateKeyPairSync('ed25519');
    const state={scope:baseline.scope,head:baseline.head,turn:0,pending:null,blocked:false};
    const guard={scope:state.scope,quarantine,publicKey:publicKey.export({type:'spki',format:'pem'})};
    // Parent witness stays alive. Acknowledgement follows independent state change.
    function request(message){
      const q=JSON.parse(message);
      assert.deepEqual(q.scope,state.scope);
      if(q.phase==='quarantine')state.blocked=true;
      else {
        if(state.blocked)return null;assert.equal(q.turn,state.turn+1);
        if(q.phase==='begin'){
          assert(!state.pending);assert.deepEqual(q.head,state.head);state.pending=q.id;
        }else{
          assert.equal(q.id,state.pending);
          if(q.phase==='check')assert.deepEqual(q.head,state.head);
          else{
            assert.equal(q.phase,'finish');
            if(q.head.sequence===state.head.sequence)assert.deepEqual(q.head,state.head);
            else assert.equal(q.head.sequence,state.head.sequence+1);
            state.pending=null;state.turn++;state.head=q.head;
          }
        }
      }
      return sign(null,Buffer.from(message),privateKey).toString('base64');
    }
    async function launch(stop){
      const child=fork(new URL('./child.mjs',import.meta.url),[],{windowsHide:true,execArgv:['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON']});
      const report={pid:child.pid,callbacks:0};
      return new Promise((ok,fail)=>{
        const timer=setTimeout(()=>{child.kill('SIGKILL');fail(Error('timeout '+stop))},20000);
        child.on('error',fail);
        child.on('message',m=>{
          if(m.message)child.send({signature:request(m.message)});
          if(m.delivered)report.callbacks++;
          if(m.status)report.status=m.status;
          if(m.reason)report.reason=m.reason;
          if(m.point){assert.equal(m.point,stop);report.at=m.point;assert(child.kill('SIGKILL'))}
        });
        child.on('exit',(code,signal)=>{
          clearTimeout(timer);
          if(stop ? report.at!==stop || code===0 : code!==0 || !report.status)
            return fail(Error(JSON.stringify({stop,code,signal,report})));
          ok({...report,code,signal});
        });
        child.send({cut:stop,guard,attempt,directory:dir,tokens,snapshot:resolve(),clock,db});
      });
    }
    const killed=cut?await launch(cut):null;
    const seq=Number((await owner.query('SELECT max(seq) FROM review_receipts')).rows[0].max);
    const beforeRestart={seq,checkpointCount:readdirSync(dir).length,
      witness:state.head.sequence,pending:!!state.pending,blocked:state.blocked,
      journal:readdirSync(quarantine).map(f=>[f,readFileSync(join(quarantine,f)).length])};
    const first=await launch(null);
    const second=await launch(null);
    output.rows.push({cut,killed,beforeRestart,first,second});
    console.log(cut,first.status,second.status,killed?.callbacks);
    writeFileSync(join(root,'outcomes.json'),JSON.stringify(output,null,2));
    assert.equal(first.callbacks,second.callbacks);
    assert.equal(first.callbacks,Number([null,'before-intent','quarantine-before'].includes(cut)));
    assert.equal(killed?.callbacks??0,Number(cut==='callback'));
  }
  console.log(JSON.stringify(output));
});

import {simulatedOperator} from './witness-fixture.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {createOfflineHost} from './host.mjs';
import {createLedger,hash} from './ledger.mjs';
import {fixtureRegistry} from './registry-fixture.mjs';
import {disposable} from './disposable.mjs';

test('REQ-OFFLINE-REVIEW-001/002 worker conflicts stop before observation and survive reconstruction',async t=>{
  const pg=createRequire(join(process.env.NIDARIUM_ROOT,'package.json'))('pg');
  const {owner,directory,setup,root}=await disposable(t,pg);
  const pool=await setup(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
  const operator=simulatedOperator(root,'check');
  const registry=await fixtureRegistry(owner);
  await registry.rotate(1);
  const exportRef=await registry.issue(1);
  await registry.confirm(exportRef);
  const principals={author:'author',reviewer:'reviewer',verifier:'verifier'};
  const pins={projectId:'p',repositoryId:'fixture/local',base:'a'.repeat(40),
    candidate:'b'.repeat(40),candidateTree:'c'.repeat(40),integration:'d'.repeat(40),
    integrationTree:'e'.repeat(40),revision:'f'.repeat(40),writer:'author',
    plan:hash('test'),generation:'1'};
  const context={repository:pins.repositoryId,base:pins.base,head:pins.candidate,
    candidate:pins.candidateTree,integration:pins.integrationTree};
  const policy={policy:pins.plan,mandatory:['test']};
  const observed=[];
  // Stop at the first observation. No scripted approval can hide an admission error.
  const attempt=worker=>createOfflineHost({
    transaction:createLedger(pool,directory,operator.client()),
    resolve:()=>({worker,exportRef,principals,pins,context,assignment:'check',ttlMs:60000,
      policies:{candidate:policy,integration:policy}}),
    identity:{authenticateServiceInTransaction:(_,role)=>({
      type:'service',principalId:principals[role],credentialGeneration:1})},
    credential:role=>role,isolated:()=>true,admitted:()=>true,
    verify:{planGatePair:()=>({candidate:policy,integration:policy})},
    observe:()=>{observed.push(worker);throw Error('Observation boundary')}
  }).run();
  for(const worker of ['reviewer','VERIFIER','author','other']) {
    assert.equal((await attempt(worker)).status,'hold');
  }
  assert.deepEqual(observed,['author','other']);
  const history=await createLedger(pool,directory,operator.client())(async tx=>tx.history);
  assert.deepEqual(history.slice(0,4).map(e=>e.reason),
    ['started','incomplete-or-unavailable','started','incomplete-or-unavailable']);
  assert.equal(history.filter(e=>e.type==='failure').length,4);
  assert.equal(history.some(e=>e.type==='approval'),false);
});

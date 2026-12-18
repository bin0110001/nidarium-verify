// Offline fixture only. No user repository, live principal or release operation.
import {execFileSync, spawnSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {planGatePair, validateGatePair} from '@nidarium/verify/gate-pair/v1';
import {summarizeNodeSuite} from '@nidarium/verify/node-tap-summary';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const roles = ['candidate','integration'];
const checks = {
  unit: "test('positive', () => assert.ok(value > 0))",
  smoke: "test('compatible', () => assert.ok(value >= minimum))"
};
const script = "const test=require('node:test'),assert=require('node:assert/strict');" +
  "const {value,minimum}=JSON.parse(require('node:fs').readFileSync(0,'utf8'));";
function observe(binding, input, cwd) {
  const runs = [...binding.selected,...binding.mandatory].map(suite => {
    const env = {...process.env};
    delete env.NODE_TEST_CONTEXT;
    delete env.NODE_OPTIONS;
    const {status, stdout, signal, error} = spawnSync(process.execPath,
      ['--input-type=commonjs','-e',script + checks[suite]],
      {cwd, env, input:JSON.stringify(input), encoding:'utf8', timeout:30000});
    assert.ifError(error);
    assert.equal(signal,null);
    const {counts} = summarizeNodeSuite({status,tap:stdout});
    const cases = [...stdout.matchAll(/^(not )?ok 1 - (positive|compatible)\r?$/gm)]
      .map(([,failed,id]) => ({id,status:failed?'failed':'passed'}));
    assert.equal(cases.length,1);
    return {suite,exit:status,complete:true,counts,cases};
  });
  return {schema:'nidarium-verify-gates/v1',binding,runs};
}

export function createReviewFixture({repository='fixture/local'}={}) {
  const root = mkdtempSync(join(tmpdir(),'verify-review-'));
  const env = {...process.env};
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  const git = (...args) => execFileSync('git',['-c','core.hooksPath=.git/no-hooks',...args],
    {cwd:root,env,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  const write = (name,n) => writeFileSync(join(root,name+'.json'),String(n));
  function commit(message) {
    git('add','-A');
    git('commit','--allow-empty','-qm',message);
  }
  git('init','-q','-b','main');
  git('config','user.name','Disposable fixture');
  git('config','user.email','fixture@example.invalid');
  git('config','commit.gpgSign','false');
  write('value',0); write('minimum',1); commit('baseline');
  git('switch','-qc','proposal');
  write('value',1); commit('candidate');
  git('switch','-q','main');
  write('note',1); commit('independent base change');
  let generation = 0, closed = false;
  function current() {
    assert(!closed);
    const base = git('rev-parse','main'), head = git('rev-parse','proposal');
    const candidate = git('rev-parse',head+'^{tree}');
    const integration = git('merge-tree','--write-tree',base,head);
    assert.match(integration,/^[0-9a-f]{40}$/);
    const context = {repository,base,head,candidate,integration};
    const policy = {policy:sha(JSON.stringify([generation,script,checks])),runner:process.version,
      environment:sha(JSON.stringify([process.platform,process.arch])),
      selected:['unit'],mandatory:['smoke'],requiredCases:{unit:['positive'],smoke:['compatible']}};
    return {context,policies:{candidate:policy,integration:structuredClone(policy)}};
  }
  function capture() {
    const {context,policies} = current();
    const plans = planGatePair(context,policies);
    assert(plans);
    const proofs = {};
    for (const role of roles) {
      const read = key => JSON.parse(git('show',context[role]+':'+key+'.json'));
      proofs[role] = observe(plans[role],{value:read('value'),minimum:read('minimum')},root);
    }
    assert.deepEqual(current(),{context,policies});
    const pair_id = randomUUID();
    const original = JSON.stringify(proofs);
    const digest = sha(original);
    const pair = {pair_id,base:context.base,candidate:context.candidate,integration:context.integration};
    let bound = false;
    function bind({author,reviewer,assignment_id,bundleBytes}) {
      assert(!bound && bundleBytes instanceof Uint8Array && bundleBytes.length);
      for (const id of [author,reviewer,assignment_id]) assert(typeof id==='string' && id.trim());
      bound = true;
      const origin = {author,reviewer,assignment_id,pair_id,bundle_sha256:'sha256:'+sha(bundleBytes)};
      return {validateGatePair,readCurrent() {
        if (closed || sha(original)!==digest) return null;
        try {return {...origin,...current(),proofs:JSON.parse(original)};} catch {return null;}
      }};
    }
    return {context,policies,pair,proofs:JSON.parse(original),bind};
  }
  return {capture,current,
    moveBase(){commit('new base, unchanged trees');},
    repair(){generation++;},
    failIntegration(){write('minimum',2);commit('incompatible integration');},
    close(){if(!closed){closed=true;rmSync(root,{recursive:true,force:true});}}
  };
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const fixture = createReviewFixture();
  try {
    const bundleBytes = Buffer.from('simulated consumer bytes\n');
    const identity = {author:'author',reviewer:'reviewer',assignment_id:'assignment-1',bundleBytes};
    const samples = [];
    function check(name,host,expected,bytes=bundleBytes) {
      const record = host.readCurrent();
      const pair = record && host.validateGatePair(record.context,record.policies,record.proofs);
      let outcome;
      if (!record) outcome='abstain';
      else if (record.author===record.reviewer || record.bundle_sha256!=='sha256:'+sha(bytes)) outcome='reject';
      else if (!pair.valid) outcome='blocked';
      else outcome='eligible';
      assert.equal(outcome,expected,name);
      samples.push({name,outcome,record,pair});
    }
    const original = fixture.capture(), host = original.bind(identity);
    assert.notEqual(original.context.candidate,original.context.integration);
    original.proofs.integration.runs.length = 0;
    host.readCurrent().proofs.candidate.runs.length = 0;
    check('clean',host,'eligible');
    check('identity conflict',fixture.capture().bind({...identity,reviewer:identity.author}),'reject');
    check('missing origin',{readCurrent:()=>null},'abstain');
    check('mismatched origin',host,'reject',Buffer.from('different bytes'));
    fixture.moveBase();
    check('moved base at consumption',host,'blocked');
    const fresh = fixture.capture().bind(identity);
    check('fresh base',fresh,'eligible');
    const before = fresh.readCurrent();
    fixture.repair();
    const after = fresh.readCurrent();
    assert.deepEqual(before.context,after.context);
    for (const role of roles) assert.notEqual(before.policies[role].policy,after.policies[role].policy);
    check('same-head repair',fresh,'blocked');
    const repaired = fixture.capture().bind(identity);
    check('fresh repair',repaired,'eligible');
    fixture.failIntegration();
    check('stale at consumption',repaired,'blocked');
    check('mandatory integration failure',fixture.capture().bind(identity),'blocked');
    for(const [index,reason] of [[4,'stale-base'],[6,'stale-policy'],[8,'stale-base']]) {
      for (const role of roles) assert(samples[index].pair[role].reasons.includes(reason));
    }
    const last = samples.at(-1);
    assert(last.pair.candidate.valid);
    assert.deepEqual(last.record.proofs.integration.runs.map(run=>run.exit),[0,1]);
    assert.deepEqual(last.pair.integration.reasons,['process-failure','failed-case']);
    console.log(JSON.stringify(samples,null,2));
  } finally {fixture.close();}
}

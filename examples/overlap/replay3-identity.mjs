// REQ-AUTO-PROFILE-002 AC-02/03. Disposable inputs for the local overlap harness.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync,cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {profile,verifyProfile} from '@nidarium/verify/trusted-profile/v1';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function variants({cwd,git,options,commands,versions,base,candidate,integration,maxAgeMs,alternate}) {
  assert(isAbsolute(alternate));
  const run = (dir,exe,...args) => execFileSync(exe,args,{cwd:dir,encoding:'utf8',timeout:15000}).trim();
  const alternateVersion = run(cwd,alternate,'--version');
  assert.notEqual(alternateVersion,versions[0]);
  const otherBase = git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid',
    'commit-tree',options().base,'-m','same content, different revision');
  assert.equal(git('rev-parse',base+'^{tree}'),git('rev-parse',otherBase+'^{tree}'));

  // Keep alternate files outside the tested index. One independent repository,
  // two scratch directories using the original object store with separate indexes.
  function workspace(name,independent=false) {
    const dir = join(cwd,'.git',name);
    mkdirSync(dir);
    for (const file of options().files) copyFileSync(join(cwd,file),join(dir,file));
    if (independent) {
      run(dir,'git','init','-q');
      run(dir,'git','config','core.autocrlf','false');
      cpSync(join(cwd,'.git','objects'),join(dir,'.git','objects'),{recursive:true});
    }
    return dir;
  }
  const otherRepo = workspace('other',true);
  const otherIntegration = workspace('integrated');
  writeFileSync(join(otherIntegration,'integration.txt'),'changed integration');
  const otherCandidate = workspace('candidate');
  writeFileSync(join(otherCandidate,'value'),'4');
  function snapshot(dir) {
    const independent = dir===otherRepo || dir===cwd;
    const invoke = (...args) => execFileSync('git',args,{cwd:dir,encoding:'utf8',timeout:15000,
      env:independent ? process.env : {...process.env,GIT_DIR:join(cwd,'.git'),
        GIT_WORK_TREE:dir,GIT_INDEX_FILE:dir+'.index'}}).trim();
    invoke('add','-A');
    return {repository:digest(invoke('rev-parse','--absolute-git-dir')),tree:invoke('write-tree'),
      files:invoke('ls-files').split(/\r?\n/),manifest:readFileSync(join(dir,'package.json'),'utf8')};
  }
  const changedCandidate = snapshot(otherCandidate).tree;
  const changedIntegration = snapshot(otherIntegration).tree;
  assert.notEqual(changedCandidate,candidate);
  assert.notEqual(changedIntegration,integration);
  const defaults = options();
  function plan(change) {
    const dir = change==='repository' ? otherRepo : change==='integration' ? otherIntegration : cwd;
    const env = {...process.env,VERIFY_FIXTURE_MODE:change==='environment' ? 'B' : 'A'};
    const node = change==='toolchain' ? alternate : commands.node[0];
    const nodeArgs = change==='commands' ? ['--no-warnings','check.cjs'] : ['check.cjs'];
    // Logical command approval and actual runtime selection are independent inputs.
    const definitions = {node:['node',...nodeArgs],python:['python',...commands.python.slice(1)]};
    const policy = {maxAgeMs:change==='policy' ? maxAgeMs-1000 : maxAgeMs};
    const approved = {...defaults.approved,commands:definitions,policy};
    const read = () => {
      const {repository,tree,files,manifest} = snapshot(dir);
      assert.equal(tree,change==='integration' ? changedIntegration : integration);
      const revision = change==='base' ? otherBase : base;
      const expected = profile({base:revision,tree,files,manifest,approved,tools:defaults.tools});
      const identity = {repository,base:revision,candidate:change==='candidate' ? changedCandidate : candidate,
        integration:tree,commands:definitions,toolchain:[run(dir,node,'--version'),...versions.slice(1)],
        environment:digest(env),policy};
      return {identity,expected,maxAgeMs:policy.maxAgeMs};
    };
    return {dir,env,commands:{node:[node,...nodeArgs],python:commands.python},read,trusted:read()};
  }
  const control = plan('control');
  return ['control',...Object.keys(control.trusted.identity)].map(change=>({
    change,A:control,B:plan(change)
  }));
}

export function checkPair(change,requests,executions) {
  const [a,b] = requests;
  const same = change==='control';
  const differences = Object.keys(a.bound.identity).filter(k=>
    digest(a.bound.identity[k])!==digest(b.bound.identity[k]));
  assert.deepEqual(differences,same ? [] : [change]);
  assert.equal(executions.length,same ? 2 : 4);
  assert.equal(new Set(executions.map(r=>r.pid)).size,executions.length);
  assert(Math.max(...executions.map(r=>r.readyMs))<=Math.min(...executions.map(r=>r.releaseMs)));
  for (const req of requests) {
    assert.equal(req.status,'passed');
    assert.deepEqual(req.passed,['node','python']);
    for (const r of req.results) {
      assert.equal(r.binding,digest(req.bound));
      assert.equal(r.joined,same && req===b);
      assert.deepEqual(r.subscribers,same ? ['A','B'] : [req.id]);
    }
  }
  for (const [i,r] of a.results.entries()) {
    assert(r.readyMs<=b.arrivalMs);
    assert.equal(r.id===b.results[i].id,same);
  }
  const crossCheck = () => verifyProfile(b.bound.expected,{profile:a.bound.expected,passed:a.passed});
  const profileMatches = ['control','repository','candidate','toolchain','environment'].includes(change);
  if (profileMatches) assert(crossCheck());
  else assert.throws(crossCheck);
  return {change,differences,profileMatches,executions,requests};
}

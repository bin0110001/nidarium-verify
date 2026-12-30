// REQ-AUTO-PROFILE-001 | Local benchmark only. No saved receipts or command discovery.
// node replay3.mjs /absolute/path/to/python
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, isAbsolute} from 'node:path';
import {profile, verifyProfile} from '@nidarium/verify/trusted-profile/v1';

const python = process.argv[2];
assert(python && isAbsolute(python));
const cwd = mkdtempSync(join(tmpdir(), 'verify-replay-'));
const run = (exe,...args) => execFileSync(exe,args,{cwd,encoding:'utf8',timeout:15000}).trim();
const git = (...args) => run('git',...args);
const write = (name,data) => writeFileSync(join(cwd,name),data);
const manifest = '{"scripts":{"test":"node check.cjs"}}';
const commands = {
  node:[process.execPath,'check.cjs'],
  python:[python,'-I','-B','check.py']
};
const approved = {gates:Object.keys(commands),commands,
  manifest:createHash('sha256').update(manifest).digest('hex')};

try {
  git('init','-q');
  git('config','core.autocrlf','false');
  const snapshot = () => { git('add','-A'); return git('write-tree'); };
  write('value','1');
  const base = snapshot();
  write('package.json',manifest);
  write('check.cjs',"require('node:assert/strict').match(require('fs').readFileSync('value','utf8'),/^[23]$/)");
  write('check.py',"from pathlib import Path\nassert Path('value').read_text() in ('2','3')");
  const tools = ['node','npm','python'];
  const versions = [process.version,run(python,'-V'),run(process.execPath,join(process.execPath,'..','node_modules/npm/bin/npm-cli.js'),'-v')];
  const options = () => ({base,tree:snapshot(),files:git('ls-files').split(/\r?\n/),
    manifest:readFileSync(join(cwd,'package.json'),'utf8'),approved,tools});
  const request = value => {
    write('value',value);
    return {value,expected:profile(options())};
  };
  const candidate = request('2'), same = request('2'), integration = request('3');
  assert.notEqual(candidate.expected.tree,integration.expected.tree);
  const receipt = {profile:candidate.expected,passed:['node','python']};
  assert.throws(()=>verifyProfile(integration.expected,receipt));
  assert.throws(()=>verifyProfile(candidate.expected,{...receipt,passed:['node']}));
  assert.throws(()=>profile({...options(),tools:['node','npm']}));
  assert.throws(()=>profile({...options(),manifest:'{"scripts":{"test":"other"}}'}));
  const changed = profile({...options(),tree:candidate.expected.tree,approved:{...approved,commands:{}}});
  assert.throws(()=>verifyProfile(changed,receipt));

  // One synchronous batch, fixed tools/environment. Group before execution only.
  function replay(requests,group) {
    const start = performance.now();
    const batches = new Map();
    for (const req of requests) {
      const key = group ? JSON.stringify(req.expected) : req;
      if (!batches.has(key)) batches.set(key,[]);
      batches.get(key).push(req);
    }
    let executions = 0;
    for (const batch of batches.values()) {
      const {value,expected} = batch[0];
      write('value',value);
      const check = () => assert.deepEqual(profile(options()),expected);
      check();
      const passed = [];
      for (const gate of expected.mandatory) {
        run(...commands[gate]);
        executions++;
        check();
        passed.push(gate);
      }
      for (const req of batch) verifyProfile(req.expected,{profile:expected,passed});
    }
    return {executions,ms:Math.round(performance.now()-start)};
  }
  const results = {versions,base,trees:[candidate.expected.tree,integration.expected.tree]};
  for (const [label,other] of Object.entries({same,integration})) {
    const rows = [];
    for (let i=0;i<5;i++) {
      const row = {};
      for (const grouped of i%2 ? [true,false] : [false,true]) {
        const result = replay([candidate,other],grouped);
        assert.equal(result.executions,grouped && label==='same' ? 2 : 4);
        row[grouped?'grouped':'baseline'] = result;
      }
      rows.push(row);
    }
    results[label] = rows;
  }
  const {overlap} = await import('./replay3-overlap.mjs');
  Object.assign(results,await overlap({cwd,write,git,options,commands,versions}));
  console.log(JSON.stringify(results,null,2));
} finally {
  rmSync(cwd,{recursive:true,force:true});
}

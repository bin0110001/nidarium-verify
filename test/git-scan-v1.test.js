import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {scanTrackedRepository,scanRepositoryHistory} from '../shared/scripts/git-scan-v1.js';

test('Git scans preserve tracked, historical, skip and redaction behavior',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'verify-git-scan-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',args,{cwd:root,stdio:'ignore'}),fake='ghp_'+'x'.repeat(36);
 git('init');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');
 fs.writeFileSync(path.join(root,'fixture.txt'),fake+'\n');fs.writeFileSync(path.join(root,'.env.fixture'),'placeholder\n');fs.writeFileSync(path.join(root,'skip.txt'),fake+'\n');git('add','.');git('commit','-m','synthetic fixture');
 const tracked=scanTrackedRepository({root,skip:name=>name==='skip.txt'});assert.equal(tracked.findings.filter(x=>x.rule==='github-token').length,1);assert.ok(tracked.findings.some(x=>x.rule==='tracked-env-file'));assert.ok(!JSON.stringify(tracked).includes(fake));
 fs.writeFileSync(path.join(root,'fixture.txt'),'removed\n');git('add','fixture.txt');git('commit','-m','remove synthetic fixture');
 const history=scanRepositoryHistory({root});assert.equal(history.commits,'2');assert.ok(history.findings.some(x=>x.rule==='github-token'&&x.where.endsWith(':fixture.txt')));assert.ok(!JSON.stringify(history).includes(fake));
});

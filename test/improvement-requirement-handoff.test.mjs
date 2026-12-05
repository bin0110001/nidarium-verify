import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {execFileSync} from 'node:child_process';
import {buildManifest,buildRoutes} from '../scripts/check-improvement-handoff.mjs';
const root=path.resolve('../Nidarium'),record=JSON.parse(fs.readFileSync(new URL('../docs/improvement-requirement-references.json',import.meta.url))),read=pin=>execFileSync('git',['-C',root,'show',pin.revision+':'+pin.path],{encoding:'utf8'}).replace(/\r\n/g,'\n');
test('pinned requirement handoff preserves source scope and reviewed route',()=>{
 const actual=buildManifest(root);assert.deepEqual(actual,record);assert.equal(actual.routes.length,1);assert.ok(actual.routes.every(x=>x.canonicalOwner==='nidarium'&&x.transfer==='pinned-reference'&&x.noFulfillmentClaim));
 const byPath=new Map(record.pins.map(p=>[p.path,read(p)])),sources=Object.fromEntries(record.pins.filter(p=>p.path.startsWith('requirements/')).map(p=>[p.path,byPath.get(p.path)])),matrix=byPath.get('docs/production-plan/requirements-matrix.md'),review=byPath.get('docs/architecture/residual-product-governance-review.md'),first=record.routes[0];
 assert.throws(()=>buildRoutes({sources:{...sources,[first.sourceFile]:sources[first.sourceFile].replace('UID: '+first.uid,'UID: REQ-FAKE-999')},matrix,review}),/missing/);
 const row=matrix.split('\n').find(x=>x.startsWith('| '+first.uid+' |'));assert.ok(row);const bad=row.replace(first.releaseScope,first.releaseScope==='Deferred from release'?'Release scope; build/verify':'Deferred from release');assert.throws(()=>buildRoutes({sources,matrix:matrix.replace(row,bad),review}),/scope/);
});

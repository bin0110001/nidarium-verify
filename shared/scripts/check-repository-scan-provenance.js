import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const source=path.resolve(process.argv[2]||'../Nidarium');
const revision='5e7c074c3327851a4de83807030f6030ab0f8998';
const original=execFileSync('git',['-C',source,'show',`${revision}:scripts/secret-scan.js`],{encoding:'utf8'}).replace(/\r\n/g,'\n');
const section=(begin,end)=>{const a=original.indexOf(begin),b=original.indexOf(end,a);assert.ok(a>=0&&b>=0);return original.slice(a,b);};
const expected="import fs from 'node:fs';\nimport path from 'node:path';\n\n"+
 section('const RULES = [','const SKIP =').replace('const RULES =','export const RULES =')+
 section('const redact = (text)','\nfunction scanText').replace('const redact =','export const redact =')+'\n'+
 section('function scanText(','\nexport function scanTracked').replace('function scanText(','export function scanText(')+'\n'+
 section('// Audits Dockerfile, compose.yaml','\nif (import.meta.url');
assert.equal(fs.readFileSync(path.join(root,'shared/scripts/repository-scan.js'),'utf8').replace(/\r\n/g,'\n'),expected);
console.log(`Repository scan provenance verified against Nidarium ${revision}`);

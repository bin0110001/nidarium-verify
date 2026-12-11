import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const revision='dec2e643f37ad1deb383ebf7d1c828de7fc93785';
const source=path.resolve(process.argv[2]||'../Nidarium');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const sourceText=execFileSync('git',['-C',source,'show',`${revision}:scripts/verify-local.js`],{encoding:'utf8'}).replace(/\r\n/g,'\n');
const target=fs.readFileSync(path.join(root,'shared/scripts/command-check.js'),'utf8').replace(/\r\n/g,'\n');
for(const name of ['probe','tapProblems']){
 const original=sourceText.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}`, 'm'))?.[0];
 assert.ok(original,`missing frozen ${name} function`);
 assert.ok(target.includes(`export ${original}`),`${name} differs from frozen source`);
}
const captureRevision='479f4104f53d9b029ffafa7deeaf4346e307e2cd';
const captureSource=execFileSync('git',['-C',source,'show',`${captureRevision}:scripts/verify-local.js`],{encoding:'utf8'}).replace(/\r\n/g,'\n');
const capture=captureSource.match(/^export function captureSuite\([\s\S]*?^}/m)?.[0];
assert.ok(capture&&target.includes(capture),'captureSuite differs from frozen source');
console.log(`Command-check provenance: 2 exact functions at ${revision}`);
console.log(`Suite capture provenance: exact function at ${captureRevision}`);

const loggingRevision='08ef0c9';
const loggingSource=execFileSync('git',['-C',source,'show',`${loggingRevision}:scripts/verify-local.js`],{encoding:'utf8'}).replace(/\r\n/g,'\n');
for(const name of ['spawnLogged','logTail']){
 const original=loggingSource.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}`, 'm'))?.[0];
 assert.ok(original&&target.includes(`export ${original}`),`${name} differs from frozen source`);
}
console.log(`File-backed logging provenance: 2 exact functions at ${loggingRevision}`);

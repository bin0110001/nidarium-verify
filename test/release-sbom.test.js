import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {buildReleaseSbom, verifySbomDigest, parseContainerImageComponents} from '../shared/scripts/release-sbom.js';

const lockfile=JSON.parse(fs.readFileSync(new URL('./fixtures/package-lock.json',import.meta.url),'utf8'));

test('REQ-DEPLOY-006 / REQ-QA-004: creates deterministic CycloneDX 1.5 SBOM and verifies digest',()=>{
 const common={lockfile,containerImages:[{ref:`postgres:17@sha256:${'a'.repeat(64)}`,file:'compose.yaml',service:'db'},{ref:'localhost/app:dev'}],source:{commit:'1'.repeat(40),repository:'https://github.com/example/repo.git',dirty:false},generatedAt:'2026-12-03T00:00:00.000Z'};
 const first=buildReleaseSbom(common),second=buildReleaseSbom(common);
 assert.equal(first.bomFormat,'CycloneDX'); assert.equal(first.specVersion,'1.5');
 assert.equal(first.bomDigest,second.bomDigest); assert.equal(verifySbomDigest(first),true);
 assert.equal(first.audit.npmCount,2); assert.equal(first.audit.containerCount,2); assert.equal(first.audit.strictPinCompliant,true);
 assert.ok(first.components.some(c=>c.name==='pg'&&c.hashes[0]?.alg==='SHA-512'));
 const tampered={...structuredClone(first),provenance:{...first.provenance,dirty:true}};
 assert.equal(verifySbomDigest(tampered),false);
});

test('REQ-DEPLOY-006 / REQ-IDN-029: reports unpinned references and redacts credentials/env secrets',()=>{
 const lock={...lockfile,packages:{...lockfile.packages,'node_modules/unpinned':{version:'0.1.0',resolved:'https://user:secretpass@registry.example/pkg.tgz'},'node_modules/env-secret':{version:'0.2.0',resolved:'https://registry.example/pkg.tgz?token=fixture-secret',integrity:'sha512-BwcI'}}};
 const sbom=buildReleaseSbom({lockfile:lock,includeDev:false,containerImages:[{ref:'caddy:2.10',file:'compose/compose.proxy.yaml',service:'proxy'}],source:{commit:'2'.repeat(40),repository:'https://ci:ghp_secret123@github.com/org/repo.git'},env:{REGISTRY_TOKEN:'fixture-secret'}});
 assert.equal(sbom.audit.strictPinCompliant,false); assert.equal(sbom.audit.unpinnedDependencies.length,1); assert.equal(sbom.audit.unpinnedImages.length,1);
 assert.equal(sbom.components.some(c=>c.name==='dev-only'),false);
 const serialized=JSON.stringify(sbom); assert.ok(!serialized.includes('secretpass')); assert.ok(!serialized.includes('ghp_secret123')); assert.ok(!serialized.includes('fixture-secret')); assert.ok(serialized.includes('[REDACTED]'));
});

test('REQ-DEPLOY-006: distinguishes pinned, variable/local and tag-only image refs',()=>{
 const result=parseContainerImageComponents([{ref:`docker.io/library/postgres:17@sha256:${'f'.repeat(64)}`},{ref:'${APP_IMAGE:-localhost/app:dev}'},{ref:'nginx:1.27'}]);
 assert.equal(result.components.length,3); assert.equal(result.unpinnedImages.length,1); assert.equal(result.unpinnedImages[0].ref,'nginx:1.27');
});

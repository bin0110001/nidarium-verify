import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'docs/requirement-ownership.json'),'utf8'));
const pinned='8cea5d6f09716850c87401f44365d7bb27512e6d';
const expectedCounts={total:21,quality:11,artifacts:10,verify:2};
function hash(text){return crypto.createHash('sha256').update(text,'utf8').digest('hex');}
function parseRequirements(text){
 return text.split(/^\[REQUIREMENT\]\r?\n/m).slice(1).map(block=>{
  const field=name=>block.match(new RegExp(`^${name}: (.*)$`,'m'))?.[1]??'';
  return {uid:field('UID'),title:field('TITLE'),statement:field('STATEMENT'),comment:field('COMMENT')};
 });
}
function readRequirements(file){return parseRequirements(fs.readFileSync(file,'utf8'));}
function matrixRows(text){
 const result=new Map();
 const lines=text.split(/\r?\n/);
 for(let index=0;index<lines.length;index++){
  const line=lines[index];
  const columns=line.split('|').map(value=>value.trim());
  if(/^REQ-(?:QA|ART)-\d{3}$/.test(columns[1]??''))result.set(columns[1],{title:columns[2],status:columns[4],releaseScope:columns[6],line:index+1});
 }
 return result;
}
function reportText(){
 const lines=['# Verify UID ownership review','','Source: Nidarium `8cea5d6f09716850c87401f44365d7bb27512e6d`; statements and metadata are pinned in [`requirement-ownership.json`](requirement-ownership.json). This is an ownership and transfer decision only. It changes no canonical requirement or acceptance state.','','| UID | Canonical owner | Source status / release scope | Acceptance / evidence provenance | Relation targets | Source and destination evidence | Ownership reason |','| --- | --- | --- | --- | --- | --- | --- |'];
 for(const row of manifest.records){
  const acceptance=`${row.acceptance.state==='accepted_as_written'?`${row.acceptance.decision_date} accepted as written`:'Not accepted'}; ${row.acceptance.record}; matrix line ${row.matrix_line}; requirements-evidence lines ${row.requirements_evidence_lines.length?row.requirements_evidence_lines.join(','):'none'}`;
  lines.push(`| ${row.uid} — ${row.title} | ${row.canonical_owner} | ${row.source_status}; ${row.release_scope} | ${acceptance}${row.acceptance.source_blob?`; source blob \`${row.acceptance.source_blob}\``:''} | ${row.relation_targets.length?row.relation_targets.map(x=>`\`${x}\``).join(', '):'None encoded'} | ${row.source_evidence.map(x=>`\`${x}\``).join(', ')}${row.destination_evidence?.length?`; destination: ${row.destination_evidence.map(x=>`\`${x}\``).join(', ')}`:''} | ${row.ownership_reason} |`);
 }
 lines.push('',`Canonical Verify statements: ${manifest.records.filter(x=>x.transfer==='copy-exact-statement').map(x=>x.uid).join(', ')}. All other ${manifest.records.length-expectedCounts.verify} UIDs are context-only in Verify and remain owned externally. No requirement is marked accepted by this handoff.`,'');
 return lines.join('\n');
}
export function validateHandoff({sourceDir=process.env.NIDARIUM_SOURCE_DIR??null,checkReport=true}={}){
 const errors=[];
 const ids=manifest.records.map(x=>x.uid),unique=new Set(ids);
 if(manifest.source_revision!==pinned)errors.push('manifest source revision is not pinned');
 if(ids.length!==expectedCounts.total||unique.size!==ids.length)errors.push(`expected ${expectedCounts.total} unique UIDs; found ${ids.length} rows and ${unique.size} unique`);
 if(manifest.records.filter(x=>x.source_file==='requirements/quality.sdoc').length!==expectedCounts.quality)errors.push('quality source UID count mismatch');
 if(manifest.records.filter(x=>x.source_file==='requirements/artifacts.sdoc').length!==expectedCounts.artifacts)errors.push('artifact source UID count mismatch');
 const verify=manifest.records.filter(x=>x.canonical_owner==='nidarium-verify');
 if(verify.length!==expectedCounts.verify||verify.some(x=>x.transfer!=='copy-exact-statement'))errors.push('Verify transfer set mismatch');
 if(manifest.records.some(x=>x.canonical_owner!=='nidarium-verify'&&x.transfer!=='external-context-only'))errors.push('external-owner transfer must be context-only');
 if(manifest.records.some(x=>x.acceptance.state==='accepted_as_written'&&x.source_status!=='Accepted'))errors.push('accepted status and acceptance provenance disagree');
 if(manifest.records.some(x=>x.acceptance.state==='not_accepted'&&x.source_status==='Accepted'))errors.push('Accepted source status lacks acceptance provenance');
 const copied=readRequirements(path.join(root,'requirements/quality.sdoc'));
 const copiedIds=copied.map(x=>x.uid);
 if(copiedIds.length!==verify.length||new Set(copiedIds).size!==copiedIds.length||verify.some(x=>!copiedIds.includes(x.uid)))errors.push('copied StrictDoc UID set is incomplete or duplicated');
 if(sourceDir){
  const git=(...args)=>execFileSync('git',['-C',sourceDir,...args],{encoding:'utf8'});
  const commit=git('rev-parse',`${pinned}^{commit}`).trim();
  if(commit!==pinned)errors.push(`source revision ${commit} does not match pinned ${pinned}`);
  for(const [file,expectedBlob] of Object.entries(manifest.source_file_blobs)){
   const actual=execFileSync('git',['-C',sourceDir,'rev-parse',`${pinned}:${file}`],{encoding:'utf8'}).trim();
   if(actual!==expectedBlob)errors.push(`${file} blob ${actual} does not match manifest ${expectedBlob}`);
  }
  const acceptedText=git('show',`${pinned}:docs/acceptance-record.md`);
  for(const row of manifest.records){const mentions=acceptedText.includes(row.uid);if((row.acceptance.state==='accepted_as_written')!==mentions)errors.push(`acceptance record/state mismatch: ${row.uid}`);}
  const all=[];
  for(const file of ['requirements/quality.sdoc','requirements/artifacts.sdoc'])all.push(...parseRequirements(git('show',`${pinned}:${file}`)));
  const relevant=all.filter(x=>unique.has(x.uid));
  if(relevant.length!==ids.length||new Set(relevant.map(x=>x.uid)).size!==ids.length||relevant.some(x=>!unique.has(x.uid)))errors.push('source candidate UID set differs from manifest (missing, extra or duplicate UID)');
  const byUid=new Map(all.map(x=>[x.uid,x]));
  const matrix=matrixRows(git('show',`${pinned}:docs/production-plan/requirements-matrix.md`));
  for(const row of manifest.records){
   const original=byUid.get(row.uid),status=matrix.get(row.uid);
   if(!original){errors.push(`source statement missing: ${row.uid}`);continue;}
   if(original.title!==row.title||hash(original.statement)!==row.statement_sha256)errors.push(`source title/statement mismatch: ${row.uid}`);
   if(!status||status.title!==row.title||status.status!==row.source_status||status.releaseScope!==row.release_scope||status.line!==row.matrix_line)errors.push(`matrix status/scope mismatch: ${row.uid}`);
   if(hash(original.title)!==row.title_sha256||hash(original.comment)!==row.comment_sha256)errors.push(`source title/comment hash mismatch: ${row.uid}`);
   const relationTargets=[...new Set(original.comment.match(/\bREQ-[A-Z]+-\d+\b/g)??[])];
   if(JSON.stringify(relationTargets)!==JSON.stringify(row.relation_targets))errors.push(`relation target mismatch: ${row.uid}`);
   const copy=copied.find(x=>x.uid===row.uid);
   if(row.canonical_owner==='nidarium-verify'&&(!copy||copy.title!==original.title||copy.statement!==original.statement||copy.comment!==original.comment))errors.push(`copied requirement fields differ from source: ${row.uid}`);
   if(row.canonical_owner!=='nidarium-verify'&&copy)errors.push(`externally owned UID copied into Verify: ${row.uid}`);
   for(const ref of row.source_evidence)try{git('cat-file','-e',`${pinned}:${ref}`);}catch{errors.push(`source evidence path missing for ${row.uid}: ${ref}`);}
  }
 }
 if(checkReport){const report=fs.readFileSync(path.join(root,'docs/uid-ownership-review.md'),'utf8');if(report!==reportText())errors.push('generated ownership review is stale relative to the manifest');}
 if(errors.length)throw new Error(errors.join('\n'));
 return {total:ids.length,quality:expectedCounts.quality,artifacts:expectedCounts.artifacts,verify:verify.length,external:ids.length-verify.length,sourceCompared:Boolean(sourceDir),statementHashes:ids.length};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const sourceDir=process.argv[2]??process.env.NIDARIUM_SOURCE_DIR??null;
 const stats=validateHandoff({sourceDir,checkReport:false});
 const reportPath=path.join(root,'docs/uid-ownership-review.md');
 if(process.argv.includes('--write-report'))fs.writeFileSync(reportPath,reportText());
 else if(!fs.existsSync(reportPath)||fs.readFileSync(reportPath,'utf8')!==reportText())throw new Error('ownership review missing/stale; run with --write-report');
 console.log(`UID handoff verified: ${stats.total} total, ${stats.verify} copied to Verify, ${stats.external} externally owned, ${stats.sourceCompared?'pinned source compared':'local snapshot only'}`);
}

import {spawnSync,execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';

const python=process.argv[2], cli=resolve('shared/scripts/nidarium-verify.js');
const out=resolve('../results-'+Date.now()),cwd=join(out,'fixture');
for(const dir of ['src/shop','tests']) mkdirSync(join(cwd,dir),{recursive:true});
const write=(file,text)=>writeFileSync(join(cwd,file),text);
const git=(...args)=>execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
git('init','-q','-b','main');
git('config','core.autocrlf','false');
write('.gitignore','.nidarium-verify/\n__pycache__/\n.pytest_cache/\n');
write('nidarium-verify.json',JSON.stringify({version:1,components:[{id:'shop',adapter:'pytest',source:['src/**'],tests:['tests/**/test_*.py'],python_roots:['src']}],execution:{python:[python]}}));
write('conftest.py',"import sys\nfrom pathlib import Path\nsys.path.insert(0,str(Path(__file__).parent / 'src'))\n");
write('src/shop/__init__.py','');
for(let i=0;i<20;i++)write('src/shop/fee'+i+'.py','fee = 1\n');
for(let i=0;i<400;i++){
 write('src/shop/rate'+i+'.py','price = '+i+'\n');
 write('src/shop/order'+i+'.py',`from shop.rate${i} import price\nfrom shop.fee${i%20} import fee\nsubtotal = price + fee\n`);
 write('src/shop/api'+i+'.py',`from shop.order${i} import subtotal\ndef quote(n):\n    return subtotal * n\n`);
 write('tests/test_quote'+i+'.py',`from shop.api${i} import quote\n\n`+[1,2,3,4].map(n=>`def test_quantity_${n}():\n    assert quote(${n}) == ${(i+1)*n}\n`).join('\n'));
}
git('add','-A');
git('-c','user.name=Local fixture','-c','user.email=fixture@localhost','commit','-qm','Synthetic Python baseline');
const base=git('rev-parse','HEAD');
console.log(out);
const summary=[];
function check(label,verb,args,exit=0) {
 const start=performance.now();
 const run=spawnSync(process.execPath,[cli,verb,...args,'--format','json'],{cwd,encoding:'utf8',timeout:360000,maxBuffer:20000000,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',PYTEST_DISABLE_PLUGIN_AUTOLOAD:'1'}});
 const ms=Math.round(performance.now()-start);
 writeFileSync(join(out,label+'.json'),run.stdout||run.stderr||String(run.error));
 if(!run.stdout) throw Error(run.stderr||String(run.error));
 const result=JSON.parse(run.stdout),sel=result.selection,c=result.execution?.components[0];
 const row={label,ms,exit:run.status,status:result.verification_status??result.status,selected:sel?.selected_count,total:sel?.total_count,counts:c?.counts,runnerMs:c?.duration_ms,fallbacks:sel?.fallbacks?.length};
 summary.push(row);
 console.log(JSON.stringify(row));
 writeFileSync(join(out,'summary.json'),JSON.stringify({base,summary},null,2));
 assert.equal(run.status,exit); if (c) assert.equal(c.counts.tests,4*sel.selected_count);
 return result;
}
const work=['--working-tree'];
check('baseline','run',[...work,'--mode','full']);
for(const [key,file,broken,fixed] of [['leaf','rate37','price = 99','price = 37'],['shared','fee7','fee = 2','fee = 1']]){
 write('src/shop/'+file+'.py',broken+'\n');
 check(key+'-plan','plan',work);
 const affected=check(key+'-affected','run',work,3);
 const full=check(key+'-full','run',[...work,'--mode','full'],3);
 const ids=x=>x.execution.components[0].failed_tests.slice().sort();
 assert.deepEqual(ids(affected),ids(full));
 assert.equal(ids(full).length,key==='leaf'?4:80);
 write('src/shop/'+file+'.py',fixed+'  # repaired\n');
 check(key+'-repair-plan','plan',work);
 check(key+'-repair','run',work);
 write('src/shop/'+file+'.py',fixed+'\n');
}
write('src/shop/rate37.py','price = 37  # documented repair\n');
check('delivery','run',['--base',base]);
check('delivery-full','run',['--base',base,'--mode','full']);

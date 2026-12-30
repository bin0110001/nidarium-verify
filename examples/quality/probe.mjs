// REQ-VIMP-007 / REQ-QA-008. Offline adapter probe. No product edits.
import {runSelection} from '../../shared/scripts/impact/runner.js';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const python=process.argv[2];
const cases=[
 ['quiet pass','3 passed, 1 skipped in 0.12s',0,'passed',4],
 ['failure exit','1 failed in 0.20s',1,'failed',1],
 ['failure summary zero exit','1 failed in 0.20s',0,'failed',1],
 ['error summary zero exit','1 error in 0.20s',0,'failed',1],
 ['unrelated text','runner error while loading configuration',0,'incomplete',null],
 ['collection only','collected 12 items',0,'incomplete',null],
 ['empty','no tests ran in 0.01s',5,'no-tests-discovered',0],
 ['partial','1 passed in 0.02s\nrunner interrupted',0,'incomplete',null],
 ['zero verdicts','0 passed in 0.01s',0,'incomplete',0],
 ['plain output','startup only',0,'incomplete',null],
 ['mixed chunks','',0,'incomplete',null]
];
const rows=[];
for(const [label,output,exit,expected,total] of cases){
 const mixed=label==='mixed chunks';
 const code=mixed?`import sys; empty='t100.py' in sys.argv; print("no tests ran in 0.03s" if empty else "100 passed in 0.02s"); sys.exit(5 if empty else 0)`:`print(${JSON.stringify(output)});raise SystemExit(${exit})`;
 const component={id:'probe',adapter:'pytest',command:[python,'-c',code]};
 const config={components:[component],execution:{python:[python],timeout_seconds:30,max_output_bytes:200000}};
 const selection={tests:Array.from({length:mixed?101:1},(_,i)=>({component:'probe',path:'t'+String(i).padStart(3,'0')+'.py'})),fallbacks:[]};
 const result=runSelection({root:process.cwd(),config,selection,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
 const {runs,counts}=result.components[0];
 assert.equal(runs.length,mixed?2:1);
 assert.equal(runs[0].exit_code,exit);
 assert.equal(result.status,expected,label); if(total!==null)assert.equal(counts.tests,total,label); rows.push({label,expected,total,actual:result.status,counts,runs});
 console.log(label,expected,result.status,counts.tests);
}
console.log(JSON.stringify(rows,null,2));

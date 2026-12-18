import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
const {pairs,scenarios,repeats,versions}=JSON.parse(readFileSync('trials.json','utf8'));
assert.equal(pairs.length,repeats*Object.keys(scenarios).length);
const sum=a=>a.reduce((t,x)=>t+x,0), mean=a=>sum(a)/a.length;
const quant=(a,q)=>a.slice().sort((x,y)=>x-y)[Math.ceil(q*a.length)-1];
const median=a=>{const s=a.slice().sort((x,y)=>x-y);return (s[Math.floor((s.length-1)/2)]+s[Math.floor(s.length/2)])/2};
const round=x=>+x.toFixed(2);
const stats=a=>a.length?{n:a.length,median:round(median(a)),p95:round(quant(a,.95))}:null;
const ids=new Set(),exe=new Set();
for(const pair of pairs) for(const mode of ['baseline','shared']){
  const row=pair[mode];
  for(const e of row.executions){
    assert(!exe.has(e.executionId));exe.add(e.executionId);
    const refs=row.requests.flatMap(r=>r.receipt.results.filter(g=>g.executionId===e.executionId).map(g=>({g,r})));
    assert.equal(refs.filter(({g})=>!g.joined).length,1);
    for(const {g,r} of refs){
      assert.deepEqual(r.receipt.binding,refs[0].r.receipt.binding);
      assert.equal(scenarios[row.kind][r.n],e.label);
      if(g.joined) assert(g.attached>=e.start && g.attached<=e.end);
    }
  }
  for(const {receipt:r,n} of row.requests){
    assert(!ids.has(r.requestId));ids.add(r.requestId);
    assert.equal(r.status,row.kind==='failure'&&n<2?'failed':row.kind==='cancel'&&n===0?'cancelled':'passed');
    assert.equal(r.results.length,2);
    if(r.status!=='cancelled')assert(r.results.every(g=>g.fresh&&g.end<=r.decision));
  }
}
const summary={versions,repeats,totalRequests:ids.size,totalExecutions:exe.size,rows:[]};
for(const kind of [...Object.keys(scenarios),'all']){
 const selected=pairs.filter(p=>p.kind===kind||kind==='all');
 for(const mode of ['baseline','shared']){
   const rows=selected.map(p=>p[mode]),requests=rows.flatMap(r=>r.requests),jobs=rows.flatMap(r=>r.executions);
   const latencies=status=>requests.filter(x=>x.receipt.status===status).map(x=>x.latency);
   const counts=rows.map(r=>r.executions.length);
   const latency=stats(requests.filter(x=>x.receipt.status!=='cancelled').map(r=>r.latency));
   const totalCpu=rows.every(r=>r.cpuMs!==null)?round(mean(rows.map(r=>r.cpuMs))):null;
   const wins=selected.filter(p=>p.shared.wallMs<p.baseline.wallMs).length;
   const row={kind,mode,trials:rows.length,starts:jobs.length,startsPerTrial:mean(counts),
     joins:requests.length*2-jobs.length,stops:jobs.filter(j=>j.stop!==undefined).length,
     exits7:jobs.filter(j=>j.code===7).length,latency,success:stats(latencies('passed')),
     failure:stats(latencies('failed')),cancel:stats(latencies('cancelled')),batch:stats(rows.map(r=>r.wallMs)),
     meanHostCpuMs:round(mean(rows.map(r=>r.hostCpuMs))),meanTotalCpuMs:totalCpu,fasterSharedBatches:wins};
   summary.rows.push(row);
   console.log(kind,mode,jobs.length,latency.median,latency.p95,totalCpu,row.meanHostCpuMs,row.batch.median,wins,row.failure,row.cancel,row.stops,row.exits7);
 }
}
console.log('Unique request IDs',ids.size,'Unique execution IDs',exe.size);
writeFileSync('summary.json',JSON.stringify(summary,null,2));

import {readFileSync} from 'node:fs';
const records=JSON.parse(readFileSync('records.json','utf8'));
let total=0;
for(let i=0;i<12;i++) for(const {id,amount} of records){
  if(!Number.isSafeInteger(id)||!Number.isSafeInteger(amount)) throw Error('schema');
  total+=amount;
}
const cpu=process.cpuUsage();
console.log(JSON.stringify({cpuMs:(cpu.user+cpu.system)/1000,total}));

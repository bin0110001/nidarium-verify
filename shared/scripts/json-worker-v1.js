import {spawn} from 'node:child_process';

// Caller selects a trusted executable, arguments, environment and result validator.
export function runBoundedJsonWorker({executable=process.execPath,args,input,env,validate,timeoutMs=150000,maxOutputBytes=4096,unavailable=()=>new Error('Check unavailable'),spawnProcess=spawn}){
 return new Promise((resolve,reject)=>{
  const child=spawnProcess(executable,args,{windowsHide:true,stdio:['pipe','pipe','ignore'],env}),chunks=[];let size=0,settled=false;
  const timer=setTimeout(()=>{child.kill();finish();},timeoutMs);
  function finish(value){if(settled)return;settled=true;clearTimeout(timer);if(value)resolve(value);else reject(unavailable());}
  child.on('error',()=>finish());child.stdin.on('error',()=>finish());child.stdout.on('data',chunk=>{size+=chunk.length;if(size>maxOutputBytes){child.kill();finish();}else chunks.push(chunk);});
  child.on('close',code=>{if(code!==0)return finish();try{const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!validate(value))return finish();finish(value);}catch{finish();}});
  child.stdin.end(JSON.stringify(input));
 });
}

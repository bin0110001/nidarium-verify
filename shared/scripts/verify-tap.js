#!/usr/bin/env node
// Runs only the command explicitly supplied by the operator. No shell or release policy.
import fs from 'node:fs';
import {captureSuite, tapProblems} from '../src/command-check.js';
import {tapProblems as exactTapProblems} from '../src/command-check-v2.js';
import {summarizeNodeSuite} from '../src/node-tap-summary.js';

function usage() {
 throw new Error('Usage: nidarium-verify-tap --log FILE [--timeout MS] [--require TITLE ...] [--require-exact TITLE ...] -- COMMAND [ARG ...]');
}
function parse(argv) {
 let log,timeout=300000;const required=[],requiredExact=[];let index=0;
 while(index<argv.length&&argv[index]!=='--'){
  const option=argv[index++],value=argv[index++];
  if(value===undefined||value==='--')usage();
  if(option==='--log'&&!log)log=value;
  else if(option==='--timeout'&&/^[1-9][0-9]*$/.test(value)){timeout=Number(value);if(!Number.isSafeInteger(timeout)||timeout>3600000)usage();}
  else if(option==='--require'&&value.trim())required.push(value);
  else if(option==='--require-exact'&&value.trim())requiredExact.push(value);
  else usage();
 }
 if(argv[index++]!=='--'||!log||!argv[index])usage();
 return {log,timeout,required,requiredExact,command:argv[index],args:argv.slice(index+1)};
}
try {
 const {log,timeout,required,requiredExact,command,args}=parse(process.argv.slice(2));
 if(fs.existsSync(log)||fs.existsSync(`${log}.exit`))throw new Error('Log or exit record already exists');
 const result=captureSuite(command,args,log,{timeout,shell:false});
 const tap=fs.readFileSync(log,'utf8');
 const summary=summarizeNodeSuite({status:result.status,tap});
 const problems=[...tapProblems(tap,required),...exactTapProblems(tap,requiredExact)];
 const c=summary.counts;
 const countProblem=Object.values(c).every(n=>n!==null)&&c.pass+c.fail+c.cancelled+c.skipped>c.tests?'inconsistent TAP totals':null;
 const failed=summary.failed||Boolean(result.error)||problems.length>0||Boolean(countProblem);
 console.log(JSON.stringify({outcome:failed?'fail':'pass',counts:c,countProblem,requiredProblems:problems,signal:result.signal??null,error:result.error?.code??null,log}));
 process.exitCode=failed?1:0;
} catch(error) {
 console.error(error.message);
 process.exitCode=2;
}

import fsp from 'node:fs/promises';
import {syncBuiltinESMExports,createRequire} from 'node:module';
import {join,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {once} from 'node:events';
const [config]=await once(process,'message');
const {cut,guard,attempt,directory,tokens,snapshot,clock}=config;
const wait=async point=>{
  if(cut===point){
    process.send({point});
    await new Promise(()=>setInterval(()=>{},1000));
  }
};
const open=fsp.open;
fsp.open=async function(path,...args){
  const file=basename(path);
  const name=file.endsWith('.open')?'intent':file.endsWith('.done')?'completion':'checkpoint';
  if(name==='intent' && cut?.startsWith('quarantine-'))throw Error('simulated missing journal');
  if(name==='intent')await wait('before-intent');
  const h=await open(path,...args);
  await wait(name+'-created');
  const write=h.writeFile.bind(h);
  const sync=h.sync.bind(h);
  h.writeFile=async data=>{
    if(cut===name+'-partial'){
      await write(data.slice(0,5));
      await wait(name+'-partial');
    }
    return write(data);
  };
  h.sync=async()=>{await sync();await wait(name+'-synced')};
  return h;
};
syncBuiltinESMExports();
const {createOfflineHost}=await import('../host.mjs');
const {createLedger}=await import('../ledger.mjs');
const {NIDARIUM_ROOT,AGENTS_ROOT,CURRENCY_FILE}=process.env;
const load=(...parts)=>import(pathToFileURL(join(...parts)));
const pg=createRequire(join(NIDARIUM_ROOT,'package.json'))('pg');
const pool=new pg.Pool(config.db);
pool.on('connect',client=>{
  const query=client.query.bind(client);
  client.query=async (sql,...args)=>{
    if(sql==='COMMIT')await wait('before-commit');
    const r=await query(sql,...args);
    if(sql==='COMMIT')await wait('after-commit');
    return r;
  };
});
guard.request=async message=>{
  const {phase}=JSON.parse(message);
  await wait(phase+'-before');
  const answer=once(process,'message');
  process.send({message});
  const [{signature}]=await answer;
  await wait(phase+'-after');
  return signature;
};
const identity=(await load(NIDARIUM_ROOT,'src/local-identity.js')).createLocalIdentity({
  persistence:{change(){throw Error()}},sessionLifetimeMs:60000,now:()=>clock});
const verify=(await load(AGENTS_ROOT,'src/host/pinned-verify.mjs')).loadGatePair();
const {createReviewCurrency}=await load(CURRENCY_FILE);
const {pins}=snapshot;
const host=createOfflineHost({
  transaction:createLedger(pool,directory,guard),verify,createReviewCurrency,
  resolve:()=>snapshot,isolated:()=>true,admitted:()=>!cut||cut.startsWith('check-')||cut==='callback',
  now:()=>clock,credential:role=>tokens[role],
  identity:{authenticateServiceInTransaction:(db,token)=>identity.authenticateServiceInTransaction({
    get:async(kind,id)=>(await db.query('SELECT value FROM principals WHERE kind=$1 AND id=$2',[kind,id])).rows[0]
  },token)},
  approval:(_db,binding)=>({binding,row:{id:'change',repo:pins.repositoryId,revision:pins.revision,
    base:pins.base,approval:binding.attempt,approvalVersion:pins.generation,approved:true}})
});
let status;
try {
  status=(await host.consume(attempt,async()=>{process.send({delivered:true});await wait('callback')})).status;
} catch(e){status='blocked';process.send({reason:e.name})}
await pool.end();
process.send({status},()=>process.disconnect());

import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync,writeFileSync,mkdirSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {once} from 'node:events';

export async function disposable(t,pg) {
  const root = mkdtempSync(join(tmpdir(),'nid-review-'));
  const data = join(root,'pg');
  const directory = join(root,'checkpoints');
  mkdirSync(directory);
  const run = (name,...args)=>execFileSync(join(process.env.PG_BIN||'',name),
    args,{windowsHide:true,timeout:60000,stdio:'ignore'});
  const password = randomBytes(32).toString('hex');
  const file = join(root,'pw');
  const listener = createServer().listen(0,'127.0.0.1');
  await once(listener,'listening');
  const port = listener.address().port;
  listener.close();
  let started=false;
  const pools=[];
  t.after(async()=>{
    await Promise.all(pools.map(pool=>pool.end()));
    if(started) run('pg_ctl','-D',data,'-m','fast','-w','stop');
    rmSync(root,{recursive:true,force:true});
  });
  writeFileSync(file,password,{mode:0o600});
  run('initdb','-U','test_owner','-D',data,'--auth=scram-sha-256','--pwfile='+file,'-E','UTF8','--locale=C');
  unlinkSync(file);
  run('pg_ctl','-D',data,'-l',join(root,'server.log'),'-o','-h 127.0.0.1 -p '+port,'-w','start');
  started=true;
  function pool(user,secret) {
    const p = new pg.Pool({host:'127.0.0.1',port,user,password:secret,database:'postgres',ssl:false});
    pools.push(p);
    return p;
  }
  const owner = pool('test_owner',password);
  const secret = randomBytes(32).toString('hex');
  return {owner,root,directory,async setup(schema){
    await owner.query(schema);
    await owner.query("CREATE ROLE test_host LOGIN PASSWORD '"+secret+"' IN ROLE review_host");
    return pool('test_host',secret);
  }};
}

import {createPublicKey,randomUUID,verify} from 'node:crypto';
import {open,readFile,readdir,realpath} from 'node:fs/promises';
import {join} from 'node:path';

// REQ-OFFLINE-REVIEW-004. Only the independent service holds the signing key.
// It serializes a lane and compares head and turn before signing each request.
export function createGuard({scope,quarantine,publicKey,request}={},directory,check) {
  const names=['installation','repository','assignment','lane'];
  check(names.every(k=>typeof scope?.[k]==='string' && scope[k].trim()===scope[k] && scope[k]) &&
    Object.keys(scope).length===5 && Number.isSafeInteger(scope.generation) && scope.generation>0 &&
    typeof request==='function' && typeof quarantine==='string' && quarantine.length>0 &&
    typeof publicKey==='string' && publicKey.startsWith('-----BEGIN PUBLIC KEY-----'));
  const key=createPublicKey(publicKey);
  check(key.asymmetricKeyType==='ed25519');
  const binding=Object.freeze({...Object.fromEntries(names.map(k=>[k,scope[k]])),generation:scope.generation});

  async function persist(file,value) {
    const handle=await open(join(quarantine,file),'wx',0o600);
    try { await handle.writeFile(value); await handle.sync(); }
    finally { await handle.close(); }
  }

  async function reserve() {
    const files=await readdir(quarantine);
    check(files.length%2===0);
    const turn=files.length/2+1;
    if(turn>1) {
      const done=JSON.parse(await readFile(join(quarantine,(turn-1)+'.done'),'utf8'));
      const last=JSON.parse(done.message);
      check(last.phase==='finish' && last.turn===turn-1 &&
        JSON.stringify(last.scope)===JSON.stringify(binding) &&
        last.id===await readFile(join(quarantine,(turn-1)+'.open'),'utf8') &&
        verify(null,Buffer.from(done.message),key,Buffer.from(done.signature,'base64')));
    }
    const id=randomUUID();
    await persist(turn+'.open',id);
    check(await realpath(directory)!==await realpath(quarantine));

    async function confirm(phase,head) {
      const message=JSON.stringify({schema:'offline.review-head.v1',scope:binding,
        turn,id,phase,head,challenge:randomUUID()});
      const signature=await request(message);
      check(typeof signature==='string' && verify(null,Buffer.from(message),key,Buffer.from(signature,'base64')));
      if(phase==='finish') await persist(turn+'.done',JSON.stringify({message,signature}));
    }
    return {scope:binding,confirm};
  }

  return async function openGuard() {
    try { return await reserve(); }
    catch (error) {
      // A failed journal open cannot itself record a withdrawal. Ask the
      // other authority to latch this generation before returning failure.
      const message=JSON.stringify({schema:'offline.review-head.v1',scope:binding,
        phase:'quarantine',challenge:randomUUID()});
      const signature=await request(message);
      check(typeof signature==='string' && verify(null,Buffer.from(message),key,Buffer.from(signature,'base64')));
      throw error;
    }
  };
}

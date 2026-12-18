// Disposable stand-in for the independent operator. Never exported by the host.
// The private key lives only for this test. State survives client reconstruction.
import {generateKeyPairSync,sign,randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {requireTrue as check} from './ledger.mjs';

export function simulatedOperator(root,assignment) {
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const path=mkdtempSync(join(root,'witness-'));
  const scope={installation:'fixture',repository:'fixture/local',assignment,lane:randomUUID(),generation:1};
  const initial={sequence:0,digest:'0'.repeat(64)};
  function save(state) {
    const filename=join(path,String(readdirSync(path).length+1));
    writeFileSync(filename,JSON.stringify(state),{flag:'wx',flush:true});
  }
  function read() {
    return JSON.parse(readFileSync(join(path,String(readdirSync(path).length)),'utf8'));
  }
  save({scope,head:initial,turn:0,pending:null});
  let quarantine=mkdtempSync(join(root,'quarantine-'));
  function request(message) {
    const q=JSON.parse(message), state=read();
    check(q.schema==='offline.review-head.v1' && equal(q.scope,state.scope) && q.challenge);
    if(q.phase==='quarantine') {
      save({...state,blocked:true});
      return sign(null,Buffer.from(message),privateKey).toString('base64');
    }
    check(!state.blocked && q.turn===state.turn+1 && q.id);
    if(q.phase==='begin') {
      check(!state.pending && equal(q.head,state.head));
      save({...state,pending:q.id});
    } else {
      check(state.pending===q.id);
      if(q.phase==='finish') {
        check(equal(q.head,state.head) || q.head.sequence===state.head.sequence+1);
        save({...state,turn:q.turn,head:q.head,pending:null});
      } else check(q.phase==='check' && equal(q.head,state.head));
    }
    return sign(null,Buffer.from(message),privateKey).toString('base64');
  }
  function client() {
    return {scope:read().scope,quarantine,request,
      publicKey:publicKey.export({type:'spki',format:'pem'})};
  }
  // Only test code holds this capability. Never derive the trusted head from
  // the database under recovery or move it backwards.
  function reconcile() {
    const state=read();
    state.scope.generation++;
    save({scope:state.scope,head:state.head,turn:0,pending:null,blocked:false});
    quarantine=mkdtempSync(join(root,'quarantine-'));
  }
  return {client,reconcile,read};
}

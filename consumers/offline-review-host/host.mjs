import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {isProxy} from 'node:util/types';
import {protectedLedger, hash, encode, requireTrue as check} from './ledger.mjs';
import {registryAdmission} from './registry.mjs';

const roles = ['candidate','integration'];
const people = ['author','reviewer','verifier'];
const barrierTypes = ['start','failure','conflict','incomplete','revocation'];
const text = value => typeof value === 'string' && value.trim() === value && value.length > 0;
const hold = Object.freeze({status:'hold'});
const latestBarrier = history => {
  for (let i = history.length - 1; i >= 0; i--)
    if (barrierTypes.includes(history[i]?.type)) return history[i];
};

// Check data descriptors before any conversion, including on failed runs.
function portable(value, seen = new Set()) {
  if (value === null || ['string','boolean'].includes(typeof value) ||
      Number.isFinite(value) && !Object.is(value,-0)) return;
  check(typeof value === 'object' && !isProxy(value) && !seen.has(value));
  seen.add(value);
  const array = Array.isArray(value);
  check(Object.getPrototypeOf(value) === (array ? Array.prototype : Object.prototype));
  const keys = Reflect.ownKeys(value);
  if (array) check(keys.pop() === 'length' && keys.length === value.length &&
    keys.every((key,i) => key === String(i)));
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(value,key);
    check(typeof key === 'string' && d.enumerable && Object.hasOwn(d,'value'));
    portable(d.value,seen);
  }
  seen.delete(value);
}

function planFor(snapshot, attempt) {
  const policies = structuredClone(snapshot.policies);
  for (const role of roles) {
    const policy = policies[role];
    check(text(policy.policy) && policy.mandatory.length > 0);
    policy.policy = hash(encode([policy.policy,snapshot.pins,snapshot.worker,snapshot.exportRef,attempt,role]));
  }
  return policies;
}

// One protected lane per assignment. All dependencies are installed by the
// independent operator. There is no request-supplied authority or history.
export function createOfflineHost({transaction, identity, credential, resolve, isolated,
  admitted, observe, agents, verify, createReviewCurrency, approval, now = Date.now}) {
  check(protectedLedger(transaction));
  async function current(db) {
    const raw = await resolve(db);
    portable(raw);
    const snapshot = structuredClone(raw);
    const {pins,context,principals,assignment,ttlMs} = snapshot;
    check(text(pins.projectId) && [pins.revision,pins.base,pins.candidate,pins.candidateTree,
      pins.integration,pins.integrationTree].every(id=>typeof id === 'string' && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(id)));
    check(text(assignment) && Number.isSafeInteger(ttlMs) && ttlMs > 0 &&
      pins.writer === principals.author && pins.repositoryId === context.repository &&
      pins.base === context.base && pins.candidate === context.head &&
      pins.candidateTree === context.candidate && pins.integrationTree === context.integration &&
      /^[0-9a-f]{64}$/.test(pins.plan) && text(pins.generation));
    check(people.every(k => text(principals[k])) &&
      new Set(people.map(k=>principals[k].toLowerCase())).size === 3);
    // REQ-OFFLINE-REVIEW-001. A delegated worker can differ from the author.
    check(text(snapshot.worker) && [principals.reviewer,principals.verifier].every(
      id => id.toLowerCase() !== snapshot.worker.toLowerCase()));
    const actors = {};
    for (const role of people) {
      // Each credential is supplied privately by its own authenticated channel.
      const actor = await identity.authenticateServiceInTransaction(db,await credential(role));
      check(actor?.type === 'service' && actor.principalId === principals[role] &&
        Number.isSafeInteger(actor.credentialGeneration) && actor.credentialGeneration >= 0);
      actors[role] = actor;
    }
    check(await isolated(db,structuredClone(actors),snapshot.worker) === true);
    check(await admitted(db,structuredClone(snapshot)) === true);
    const registry = await registryAdmission(db,snapshot);
    return structuredClone({snapshot,actors,registry});
  }

  async function approvedScope(db,pins,attempt,advice,receipts) {
    const binding = {pins,attempt,artifact:advice.artifact_digest,receipts:receipts.map(r=>r.digest)};
    const decision = await approval(db,structuredClone(binding));
    portable(decision);
    check(text(binding.artifact) && equal(decision?.binding,binding));
    return decision.row;
  }

  async function live(tx,start) {
    check(equal(tx.scope,start.recovery));
    check(tx.history.at(-1)?.attempt === start.attempt && tx.history.at(-1).reason !== 'conflict');
    // A later barrier makes the start digest stale for both roles and approval.
    const barrier = latestBarrier(tx.history);
    check(barrier?.type === 'revocation' && barrier.reason === 'admitted' &&
      barrier.digest === start.digest && barrier.attempt === start.attempt);
    check(equal(start.authority,await current(tx.db)));
    const time = now();
    check(Number.isSafeInteger(time) && time >= start.at &&
      time - start.at < start.authority.snapshot.ttlMs);
  }

  async function run(replay) {
    const attempt = randomUUID();
    try {
      // Commit the fence even if authentication, observation or review fails.
      const entered = await transaction(async tx=>{
        const last = tx.history.at(-1);
        if (equal(last?.recovery,tx.scope) &&
            (last?.type === 'pass' || ['started','admitted','conflict'].includes(last?.reason))) {
          await tx.append({type:'revocation',attempt:last.attempt,reason:'conflict',rejected:attempt});
          return false;
        }
        await tx.append({type:'revocation',attempt,reason:'started'});
        return true;
      });
      if (!entered) return hold;
      const start = await transaction(async tx=>{
        check(tx.history.at(-1)?.attempt === attempt && tx.history.at(-1).reason === 'started');
        const authority = await current(tx.db);
        check(tx.scope.assignment===authority.snapshot.assignment &&
          tx.scope.repository===authority.snapshot.context.repository);
        return tx.append({type:'revocation',attempt,authority,at:now(),reason:'admitted'});
      });
      const {snapshot} = start.authority;
      const {context,principals,assignment,selection,pins} = snapshot;
      const policies = planFor(snapshot,attempt);
      const plans = verify.planGatePair(context,policies);
      check(plans);
      const proofs = {};
      for (const phase of roles) {
        await transaction(tx=>live(tx,start));
        const raw = await observe(phase,structuredClone(plans[phase]),attempt);
        portable(raw);
        const verdict = verify.validateGateEvidence(plans[phase],raw);
        proofs[phase] = structuredClone(raw);
        await transaction(async tx=>{
          await live(tx,start);
          await tx.append({type:verdict.valid?'pass':'failure',attempt,phase,pins,
            ...(verdict.valid?{after:start.digest}:{}),
            principal:principals.verifier,proof:proofs[phase],verdict});
        });
        check(verdict.valid);
      }
      check(verify.validateGatePair(context,policies,proofs).valid);
      const authority = {author:principals.author,reviewer:principals.reviewer,assignment_id:assignment};
      const issuer = agents.createOfflineIssuer({issuer:principals.verifier,assignment_id:assignment});
      const pair = {pair_id:attempt,base:context.base,candidate:context.candidate,integration:context.integration};
      let bundle;
      const captured = {context,policies,proofs,pair,bind({bundleBytes}) {
        bundle = bundleBytes.toString('utf8');
        const bundle_sha256 = 'sha256:'+hash(bundleBytes);
        return {readCurrent:()=>({...authority,context,policies,proofs,pair_id:attempt,bundle_sha256})};
      }};
      const session = agents.bindOfflineReview({issuer,capture:()=>captured,authority,selection});
      // Agent output is never exposed before the second authority check.
      await transaction(tx=>live(tx,start));
      await session.review(replay);
      const advice = session.currentAdvice();
      return await transaction(async tx=>{
        await live(tx,start);
        check(advice.recommendation === 'pass_within_scope' && advice.pair_id === attempt);
        const receipts = tx.history.slice(-2);
        check(roles.every((phase,i)=> receipts[i]?.attempt === attempt &&
          receipts[i].phase === phase && receipts[i].type === 'pass' &&
          receipts[i].after === start.digest &&
          equal(receipts[i].proof,proofs[phase])));
        // Only the independent external authority can supply the scope row.
        const row = await approvedScope(tx.db,pins,attempt,advice,receipts);
        check(row?.approved === true && text(row.id) && text(row.approval) &&
          row.approvalVersion === pins.generation && row.repo === pins.repositoryId &&
          row.revision === pins.revision && row.base === pins.base);
        await live(tx,start);
        await tx.append({type:'approval',attempt,pins,reviewer:principals.reviewer,
          after:start.digest,receipts:receipts.map(e=>e.digest),row,advice,bundle});
        return {status:'recorded',attempt};
      });
    } catch {
      await transaction(async tx=>{
        if (tx.history.at(-1)?.attempt === attempt)
          await tx.append({type:'failure',attempt,reason:'incomplete-or-unavailable'});
      });
      return hold;
    }
  }

  async function consume(attempt, onAdvice) {
    return transaction(async tx=>{
      const last = tx.history.at(-1);
      if (!text(attempt) || last?.attempt !== attempt || last.type !== 'approval') return hold;
      try {
        const [start,a,b] = tx.history.slice(-4);
        check(start?.type === 'revocation' && start.reason === 'admitted' &&
          start.attempt === attempt && typeof start.digest === 'string' &&
          start.authority?.snapshot &&
          a?.type === 'pass' && a.attempt === attempt && a.phase === 'candidate' &&
          b?.type === 'pass' && b.attempt === attempt && b.phase === 'integration' &&
          a.after === start.digest && b.after === start.digest &&
          last.after === start.digest && equal(last.receipts,[a.digest,b.digest]));
        const {snapshot} = start.authority;
        const {pins,context,principals} = snapshot;
        check(equal(a.pins,pins) && equal(b.pins,pins) && equal(last.pins,pins) &&
          a.principal === principals.verifier && b.principal === principals.verifier &&
          last.reviewer === principals.reviewer);
        await live(tx,start);
        check(verify.validateGatePair(context,planFor(snapshot,attempt),
          {candidate:a.proof,integration:b.proof}).valid);
        const proofs = [a,b].map(({phase,digest,principal})=>({phase,digest,principal,pins,
          passed:true,commit:pins[phase],tree:pins[phase+'Tree']}));
        const row = await approvedScope(tx.db,pins,attempt,last.advice,[a,b]);
        check(equal(row,last.row));
        const ledger = {version:'workflow.protected-reviews.v1',current:async (t,scope)=>{
          check(t === tx && Object.keys(scope).every(k=>scope[k] === pins[k]));
          return {scope,authenticated:true,current:true,events:tx.history,head:tx.history.length};
        }};
        const currency = createReviewCurrency({ledger});
        const project = currency.projection({version:'workflow.review-scopes.v1',
          current:async()=>({row,pins,proofs})});
        check(equal(await project(tx,[row.id]),[row]));
        await live(tx,start);
        await tx.confirm();
        const result = {status:'advisory',attempt,advice:last.advice};
        // An optional trusted, advisory-only consumer runs under the same
        // lane lock. A returned value is historical as soon as the lock ends.
        if (onAdvice) await onAdvice(structuredClone(result));
        return result;
      } catch {
        await tx.append({type:'revocation',attempt,reason:'lost-authority'});
        return hold;
      }
    });
  }
  return Object.freeze({version:'offline.review-host.v1',run,consume});
}

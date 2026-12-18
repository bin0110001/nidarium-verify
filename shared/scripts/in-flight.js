// REQ-AUTO-PROFILE-001 / REQ-AUTO-PROFILE-002. The host owns all authority.
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {addAbortListener} from 'node:events';
import {profile, verifyProfile} from './trusted-profile.js';

function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function strings(values) {
  assert(Array.isArray(values) && values.length > 0);
  for (const value of values) assert(typeof value === 'string' && value.trim().length);
}

// Accept only the fixed v1 schema. Never forward a manifest command to the host.
function resolve(grant) {
  const {immutable, repository, base, candidate, integration, toolchain, environment,
    approved, files, tools, manifest} = structuredClone(grant);
  assert.equal(immutable, true);
  for (const hash of [repository, toolchain, environment, approved.policy]) {
    assert.match(hash, /^[a-f0-9]{64}$/);
  }
  for (const ref of [base, candidate, integration]) assert.match(ref, /^[a-f0-9]{40}$/);
  const {id, maxAgeMs, commands, gates} = approved;
  if (files.includes('package.json')) assert.equal(typeof manifest, 'string');
  strings([id]);
  strings(gates);
  assert(Number.isSafeInteger(maxAgeMs) && maxAgeMs > 0 && maxAgeMs <= 2147483647);
  assert.deepEqual(Object.keys(commands).sort(), [...gates].sort());
  for (const gate of gates) strings(commands[gate]);
  // Reject non-JSON definitions which could collapse to the same policy digest.
  assert.deepEqual(JSON.parse(JSON.stringify(approved)), approved);
  const expected = profile({base, tree:integration, approved, files, tools, manifest});
  const binding = {repository, base, candidate, integration, toolchain, environment,
    profileId:id, policy:approved.policy, maxAgeMs, commands:digest(commands), expected};
  return {binding, commands};
}

/**
 * One instance per trusted host. authorize(request) synchronously returns immutable
 * input evidence and approved configuration or null. launch receives a trusted argv
 * and must expose synchronous liveness and a terminal outcome promise.
 */
export function createGateVerifier({authorize, launch, now = () => performance.now()}) {
  const active = new Map();
  // A join reuses a job, but each launch needs its own completion. Keep only
  // weak identities across invalidation so no verdict or promise is retained.
  const completions = new WeakSet();
  // A replaced gate may still be running for an earlier request.
  const running = new Set();
  let generation = Symbol();
  let lastTime = 0;
  function readTime() {
    if (lastTime === null) return null;
    try {
      const time = now();
      // A nested request may have lost the clock while now() was running.
      if (lastTime !== null && Number.isFinite(time) && time >= lastTime) return lastTime = time;
    } catch {
      // Time cannot be established. Never resume on a different clock origin.
    }
    lastTime = null;
    return null;
  }

  // A host revocation also covers gates that closed before the request decided.
  function invalidate() {
    generation = Symbol();
    active.clear();
    for (const job of [...running]) job.stop('invalid');
  }

  function acquire(binding, gate, command, epoch, signal) {
    const key = digest([binding, gate]);
    const current = active.get(key);
    let live = false;
    if (current) {
      try {
        live = current.running() === true;
      } catch {
        // Independent execution remains authorized. No liveness means no join.
      }
    }
    // Both host callbacks can cancel or revoke while we check liveness and age.
    const at = readTime();
    if (signal?.aborted) return null;
    assert(at !== null && generation === epoch);
    if (live && !current.outcome && at >= current.start && at - current.start < binding.maxAgeMs) {
      current.users++;
      return {job:current, attached:at, joined:true};
    }

    const controller = new AbortController();
    const done = Promise.withResolvers();
    const start = at;
    const job = {id:randomUUID(), gate, start, users:1, done:done.promise, profile:structuredClone(binding.expected)};
    function finish(outcome, stop = false) {
      if (job.outcome) return;
      job.end = readTime();
      job.outcome = outcome;
      running.delete(job);
      clearTimeout(job.timer);
      // A late completion must not remove a newer execution of this gate.
      if (active.get(key) === job) active.delete(key);
      done.resolve();
      if (stop) controller.abort();
    }
    job.stop = reason => finish(reason, true);
    running.add(job);
    try {
      const handle = launch({gate, executionId:job.id, binding:structuredClone(binding),
        command:[...command], signal:controller.signal});
      const completion = handle.done;
      assert(completion instanceof Promise && !completions.has(completion));
      completions.add(completion);
      job.running = () => handle.isRunning();
      completion.then(result => {
        const allowed = ['passed', 'failed', 'interrupted', 'timeout'];
        finish(allowed.includes(result) ? result : 'incomplete');
      }, () => finish('failed'));
      assert.equal(typeof handle.isRunning, 'function');
      const launched = readTime();
      if (launched === null || generation !== epoch) {
        finish(generation !== epoch ? 'invalid' : 'incomplete', true);
        return {job, attached:start, joined:false};
      }
      const remaining = binding.maxAgeMs - (launched - start);
      if (!(remaining > 0)) {
        finish('timeout', true);
        return {job, attached:start, joined:false};
      }
      job.timer = setTimeout(() => finish('timeout', true), Math.ceil(remaining));
      active.set(key, job);
    } catch {
      finish('incomplete', true);
    }
    return {job, attached:start, joined:false};
  }

  async function submit(request, {signal} = {}) {
    const requestId = randomUUID();
    const epoch = generation;
    const arrival = readTime();
    const leases = [];
    const cancelled = Promise.withResolvers();
    let binding, listener;
    function detach() {
      for (const lease of leases) {
        if (lease.detached) continue;
        lease.detached = true;
        const {job} = lease;
        if (--job.users === 0 && !job.outcome) job.stop('cancelled');
        // AC-09/10. A shared job may finish between detachment and evidence().
        lease.snapshot = {outcome:job.outcome, end:job.end};
      }
    }
    function evidence(status) {
      const decision = readTime();
      // The final host callback can cancel this subscriber before delivery.
      if (signal?.aborted) status = 'cancelled';
      if (status !== 'cancelled') {
        if (generation !== epoch) status = 'invalid';
        else if (decision === null) status = 'incomplete';
      }
      // A resolved profile can outlive a partially completed acquisition loop.
      const mandatory = binding?.expected.mandatory ?? [];
      const results = mandatory.map((gate, index) => {
        const lease = leases[index];
        if (!lease) {
          return {gate, executionId:null, joined:false, start:null, attached:null, end:null,
            age:null, fresh:false, executionOutcome:null, outcome:'not-started'};
        }
        const {job, attached, joined} = lease;
        const age = decision === null ? null : decision - job.start;
        const fresh = status !== 'invalid' && age !== null && decision >= attached &&
          age >= 0 && age < binding.maxAgeMs;
        const {outcome:executionOutcome = null, end = null} = lease.snapshot ?? job;
        let outcome = executionOutcome ?? 'incomplete';
        if (status === 'cancelled' || status === 'invalid') outcome = status;
        else if (age === null) outcome = 'incomplete';
        else if (outcome === 'passed' && !fresh) outcome = 'expired';
        return {gate:job.gate, executionId:job.id, joined, attached, start:job.start,
          end, age, fresh, executionOutcome, outcome};
      });
      if (!status) {
        status = results.find(r => r.outcome !== 'passed')?.outcome ?? 'passed';
        if (status === 'passed') {
          const passed = results.map(r => r.gate);
          for (const {job} of leases) verifyProfile(binding.expected, {profile:job.profile, passed});
        }
      }
      return {requestId, arrival, decision, binding, results, status};
    }

    try {
      if (signal?.aborted) return evidence('cancelled');
      if (arrival === null) return evidence('incomplete');
      const grant = authorize(request);
      if (!grant) return evidence('denied');
      const resolved = resolve(grant);
      binding = resolved.binding;
      if (signal) listener = addAbortListener(signal, () => {
        detach();
        cancelled.resolve();
      });
      for (const gate of binding.expected.mandatory) {
        if (signal?.aborted) return evidence('cancelled');
        if (generation !== epoch) return evidence('invalid');
        const lease = acquire(binding, gate, resolved.commands[gate], epoch, signal);
        if (!lease) return evidence('cancelled');
        leases.push(lease);
      }
      if (signal?.aborted) return evidence('cancelled');
      await Promise.race([Promise.all(leases.map(l => l.job.done)), cancelled.promise]);
      return evidence();
    } catch {
      return evidence('incomplete');
    } finally {
      listener?.[Symbol.dispose]();
      detach();
    }
  }

  return {submit, invalidate};
}

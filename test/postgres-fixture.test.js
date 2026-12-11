import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {alive,attemptStop,removeFixture,stopCluster,sweepFixtures} from '../shared/scripts/postgres-fixture.js';

test('the sweep removes a fixture whose owner is gone and keeps one whose owner is alive', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nidarium-sweep-')), gone = path.join(base, 'nidarium-verify-4242-gone'), live = path.join(base, `nidarium-verify-${process.pid}-live`), other = path.join(base, 'not-a-fixture');
  try {
    for (const dir of [gone, live, other]) fs.mkdirSync(dir);
    const swept = sweepFixtures({base, ownerAlive: (pid) => pid === process.pid});
    assert.deepEqual(swept.removed, [gone]);
    assert.deepEqual(swept.failed, []);
    assert.equal(fs.existsSync(gone), false, 'a fixture whose owner is gone is removed');
    assert.equal(fs.existsSync(live), true, 'a fixture whose owner is alive is left alone');
    assert.equal(fs.existsSync(other), true, 'a directory without the fixture prefix is never touched');
  } finally {
    fs.rmSync(base, {recursive: true, force: true, maxRetries: 3});
  }
});

test('the sweep removes a fixture with no owner in its name', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nidarium-sweep-')), old = path.join(base, 'nidarium-verify-BumoU8');
  try {
    fs.mkdirSync(old);
    assert.deepEqual(sweepFixtures({base}).removed, [old], 'a fixture from before the owner was in the name is removed');
  } finally {
    fs.rmSync(base, {recursive: true, force: true, maxRetries: 3});
  }
});

test('the sweep keeps a fixture whose server still runs instead of deleting its data', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nidarium-sweep-')), held = path.join(base, 'nidarium-verify-4242-held');
  try {
    fs.mkdirSync(path.join(held, 'data'), {recursive: true});
    fs.writeFileSync(path.join(held, 'data', 'postmaster.pid'), `${process.pid}\n`);
    const swept = sweepFixtures({base, ownerAlive: () => false});
    assert.deepEqual(swept.removed, []);
    assert.deepEqual(swept.failed.map((failure) => failure.root), [held]);
    assert.equal(fs.existsSync(path.join(held, 'data', 'postmaster.pid')), true, 'a running server is never left without its data');
  } finally {
    fs.rmSync(base, {recursive: true, force: true, maxRetries: 3});
  }
});

test('the sweep removes a fixture whose server has exited without pg_ctl', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nidarium-sweep-')), stale = path.join(base, 'nidarium-verify-4242-stale'), exited = spawnSync(process.execPath, ['-e', ''], {encoding: 'utf8'});
  try {
    fs.mkdirSync(path.join(stale, 'data'), {recursive: true});
    fs.writeFileSync(path.join(stale, 'data', 'postmaster.pid'), `${exited.pid}\n`);
    assert.deepEqual(sweepFixtures({base, ownerAlive: () => false}).removed, [stale], 'a stale postmaster.pid needs no stop');
  } finally {
    fs.rmSync(base, {recursive: true, force: true, maxRetries: 3});
  }
});

test('a fixture is kept when its server cannot be stopped', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nidarium-sweep-')), kept = path.join(base, 'nidarium-verify-4242-kept');
  try {
    fs.mkdirSync(path.join(kept, 'data'), {recursive: true});
    fs.writeFileSync(path.join(kept, 'data', 'postmaster.pid'), `${process.pid}\n`);
    const swept = removeFixture(null, kept, {status: 3});
    assert.equal(swept.removed, false);
    assert.equal(swept.message, 'a PostgreSQL server still holds it');
    assert.equal(fs.existsSync(path.join(kept, 'data', 'postmaster.pid')), true, 'a failed stop never deletes the data directory');
  } finally {
    fs.rmSync(base, {recursive: true, force: true, maxRetries: 3});
  }
});

test('a fixture is removed once its server has stopped', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nidarium-sweep-')), stopped = path.join(base, 'nidarium-verify-4242-stopped');
  try {
    fs.mkdirSync(path.join(stopped, 'data'), {recursive: true});
    fs.writeFileSync(path.join(stopped, 'data', 'postmaster.pid'), `${process.pid}\n`);
    assert.deepEqual(removeFixture(null, stopped, {status: 0}), {removed: true});
    assert.equal(fs.existsSync(stopped), false, 'a stopped server\'s directory is removed');
  } finally {
    fs.rmSync(base, {recursive: true, force: true, maxRetries: 3});
  }
});

test('a stop that throws is reported as a failure and keeps the cluster', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nidarium-sweep-')), kept = path.join(base, 'nidarium-verify-4242-throwing');
  try {
    fs.mkdirSync(path.join(kept, 'data'), {recursive: true});
    fs.writeFileSync(path.join(kept, 'data', 'postmaster.pid'), `${process.pid}\n`);
    const {stopped, failure} = attemptStop(() => {
      throw new Error('pg_ctl could not run');
    });
    assert.equal(stopped.status, null, 'a stop that throws has no result');
    assert.equal(failure, 'pg_ctl could not run');
    assert.deepEqual(removeFixture(null, kept, stopped), {removed: false, message: 'a PostgreSQL server still holds it'});
    assert.equal(fs.existsSync(path.join(kept, 'data', 'postmaster.pid')), true, 'a cluster whose stop throws is kept');
  } finally {
    fs.rmSync(base, {recursive: true, force: true, maxRetries: 3});
  }
});

test('stopDatabase reports FAIL and keeps the cluster when the stop attempt fails', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nidarium-sweep-')), root = path.join(base, 'nidarium-verify-4242-failed'), reports = [];
  const cluster = {bin: null, root, data: path.join(root, 'data'), ctlLog: path.join(root, 'pg_ctl.log')}, report = (name, outcome, detail) => reports.push({name, outcome, detail});
  try {
    fs.mkdirSync(path.join(root, 'data'), {recursive: true});
    fs.writeFileSync(path.join(root, 'data', 'postmaster.pid'), `${process.pid}\n`);
    assert.deepEqual(stopCluster(cluster, {stop: () => {
      throw new Error('pg_ctl could not run');
    }, report}).removed, false);
    assert.deepEqual(stopCluster(cluster, {stop: () => ({status: 3}), report}).removed, false);
    assert.deepEqual(reports, [
      {name: 'Stop the local PostgreSQL cluster', outcome: 'FAIL', detail: 'pg_ctl could not run'},
      {name: 'Stop the local PostgreSQL cluster', outcome: 'FAIL', detail: ''}
    ]);
    assert.equal(fs.existsSync(path.join(root, 'data', 'postmaster.pid')), true, 'a failed stop keeps the cluster');
  } finally {
    fs.rmSync(base, {recursive: true, force: true, maxRetries: 3});
  }
});

test('alive tells a running process from one that has exited', () => {
  assert.equal(alive(process.pid), true);
  const exited = spawnSync(process.execPath, ['-e', ''], {encoding: 'utf8'});
  assert.equal(alive(exited.pid), false, 'a process that has exited is not alive');
});


test('an externally supplied database remains caller-owned',async()=>{
 const {startDatabase}=await import('../shared/scripts/postgres-fixture.js');const previous=process.env.NIDARIUM_TEST_DATABASE_URL;process.env.NIDARIUM_TEST_DATABASE_URL='postgresql://fixture.invalid/disposable';
 try{assert.deepEqual(await startDatabase({record:()=>{throw Error('must not report owned cluster')}}),{url:'postgresql://fixture.invalid/disposable',owned:false});}
 finally{if(previous===undefined)delete process.env.NIDARIUM_TEST_DATABASE_URL;else process.env.NIDARIUM_TEST_DATABASE_URL=previous;}
});

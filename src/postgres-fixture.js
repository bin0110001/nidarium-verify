import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {probe,spawnLogged,logTail} from './command-check.js';
const fixturePrefix='nidarium-verify-';
function run(command,args,options){const result=probe(command,args,options);if(result.error)throw result.error;return result;}

export function exe(bin, name) {
  return path.join(bin, process.platform === 'win32' ? `${name}.exe` : name);
}

function postgresVersion(bin) {
  return probe(exe(bin, 'pg_ctl'), ['--version'], {timeout: 30000}).stdout || '';
}

function findPostgresBin() {
  const candidates = [];
  if (process.env.NIDARIUM_TEST_POSTGRES_BIN) candidates.push(process.env.NIDARIUM_TEST_POSTGRES_BIN);
  const onPath = probe(process.platform === 'win32' ? 'where' : 'which', ['pg_ctl'], {timeout: 30000});
  if (onPath.status === 0) candidates.push(path.dirname(onPath.stdout.split(/\r?\n/)[0].trim()));
  if (process.platform === 'win32') {
    const root = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'PostgreSQL');
    if (fs.existsSync(root)) for (const name of fs.readdirSync(root)) candidates.push(path.join(root, name, 'bin'));
  } else {
    for (const base of ['/usr/lib/postgresql', '/usr/local/pgsql', '/opt/homebrew/opt']) {
      if (!fs.existsSync(base)) continue;
      for (const name of fs.readdirSync(base)) candidates.push(path.join(base, name, 'bin'));
    }
  }
  const found = candidates.find((bin) => fs.existsSync(exe(bin, 'pg_ctl')) && fs.existsSync(exe(bin, 'initdb')) && /17(\.|\s|$)/.test(postgresVersion(bin)));
  if (!found) throw new Error('PostgreSQL 17 is required: install it, set NIDARIUM_TEST_POSTGRES_BIN to its bin directory, or set NIDARIUM_TEST_DATABASE_URL to a disposable database');
  return found;
}

// A killed shell cannot run this script's cleanup, so a later run stops and
// removes the clusters a dead run left in the temp directory. Only this
// script's own prefix is touched, and a fixture whose owner process is still
// alive is left alone in case another run is using it.
export function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

export function sweepFixtures({bin, base = fs.realpathSync(os.tmpdir()), ownerAlive = alive} = {}) {
  const removed = [], failed = [];
  for (const entry of fs.readdirSync(base, {withFileTypes: true})) {
    if (!entry.isDirectory() || !entry.name.startsWith(fixturePrefix)) continue;
    // The owner's process ID is in the directory name, so a fixture written by
    // an older version has no owner and is swept.
    const root = path.join(base, entry.name), owner = Number(entry.name.slice(fixturePrefix.length).split('-')[0]);
    if (owner > 0 && ownerAlive(owner)) continue;
    const swept = removeFixture(bin, root);
    if (swept.removed) removed.push(root);
    else failed.push({root, message: swept.message});
  }
  return {removed, failed};
}

// Removes a fixture only after its server is stopped: a caller that has already
// tried passes the result, and otherwise the stop is attempted here. A stop that
// did not succeed keeps the directory for a later run rather than deleting a
// live server's data, unless a stale postmaster.pid names a process that is gone.
export function removeFixture(bin, root, stopped = null) {
  if (!path.basename(root).startsWith(fixturePrefix)) throw new Error(`Refusing to remove unexpected fixture path ${root}`);
  const data = path.join(root, 'data'), pidFile = path.join(data, 'postmaster.pid'), exists = fs.existsSync(pidFile);
  const attempt = exists && stopped === null ? (bin ? probe(exe(bin, 'pg_ctl'), ['-D', data, '-m', 'immediate', '-w', 'stop'], {timeout: 120000}) : null) : stopped;
  if (exists && attempt?.status !== 0 && running(pidFile)) return {removed: false, message: 'a PostgreSQL server still holds it'};
  // Windows can keep a just-stopped server's files busy for a moment; whatever
  // is left is swept by the next run, so removal is best effort here.
  try {
    fs.rmSync(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 200});
  } catch (error) {
    return {removed: false, message: error.message};
  }
  return {removed: true};
}

// A postmaster.pid that cannot be read may still name a live process, so it
// counts as running rather than risking the deletion of a live server's data.
function running(pidFile) {
  try {
    const pid = Number(fs.readFileSync(pidFile, 'utf8').split(/\r?\n/)[0]);
    return pid > 0 && alive(pid);
  } catch {
    return true;
  }
}

// A stop that throws is a failure with no result, so the caller reports it and
// keeps the cluster.
export function attemptStop(stop) {
  try {
    return {stopped: stop()};
  } catch (error) {
    return {stopped: {status: null}, failure: error.message};
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const port = listener.address().port;
      listener.close(() => resolve(port));
    });
  });
}

export async function startDatabase({record}) {
  if (process.env.NIDARIUM_TEST_DATABASE_URL) {
    console.log('Using NIDARIUM_TEST_DATABASE_URL for this run; it will not be stopped or changed.');
    return {url: process.env.NIDARIUM_TEST_DATABASE_URL, owned: false};
  }
  const bin = findPostgresBin(), swept = sweepFixtures({bin});
  for (const root of swept.removed) console.log(`Removed a disposable cluster a killed run left behind: ${root}`);
  for (const failure of swept.failed) console.log(`Could not remove a leftover disposable cluster ${failure.root}: ${failure.message}`);
  const port = await freePort();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${fixturePrefix}${process.pid}-`));
  const data = path.join(root, 'data');
  // pg_ctl's -l file belongs to the server; keep its own output in a second file, since
  // Windows refuses two writers of the same file.
  const log = path.join(root, 'postgres.log');
  const ctlLog = path.join(root, 'pg_ctl.log');
  const started = {url: '', owned: true, bin, data, log, ctlLog, root};
  try {
    const init = run(exe(bin, 'initdb'), ['-D', data, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8'], {timeout: 120000});
    if (init.status !== 0) throw new Error(`initdb failed: ${init.stderr || init.stdout}`);
    const start = spawnLogged(exe(bin, 'pg_ctl'), ['-D', data, '-l', log, '-o', `-p ${port} -h 127.0.0.1`, '-w', 'start'], ctlLog, {timeout: 120000});
    if (start.status !== 0) throw new Error(`pg_ctl start failed: ${logTail(ctlLog)} ${logTail(log)}`);
    const created = run(exe(bin, 'createdb'), ['-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', 'nidarium_test'], {timeout: 60000});
    if (created.status !== 0) throw new Error(`createdb failed: ${created.stderr || created.stdout}`);
    started.url = `postgresql://postgres:postgres@127.0.0.1:${port}/nidarium_test`;
    record('Local PostgreSQL', 'PASS', 'started a disposable cluster');
    return started;
  } catch (error) {
    const swept = removeFixture(bin, root);
    if (!swept.removed) console.log(`Left ${root} behind for the next run: ${swept.message}`);
    throw error;
  }
}

// Stops the cluster a run started: a stop that fails or throws is reported as
// FAIL, and the directory stays for the next run to remove.
export function stopCluster(cluster, {stop, report}) {
  const {stopped, failure} = attemptStop(stop);
  report('Stop the local PostgreSQL cluster', stopped.status === 0 ? 'PASS' : 'FAIL', stopped.status === 0 ? '' : failure || logTail(cluster.ctlLog));
  const swept = removeFixture(cluster.bin, cluster.root, stopped);
  if (!swept.removed) console.log(`Left ${cluster.root} behind for the next run: ${swept.message}`);
  return swept;
}


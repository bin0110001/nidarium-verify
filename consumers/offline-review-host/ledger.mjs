import {createGuard} from './guard.mjs';
import {createHash} from 'node:crypto';
import {open, readFile, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
export const hash = value => createHash('sha256').update(value).digest('hex');
export function requireTrue(condition) {
  if (!condition) throw Error('Offline review unavailable');
}

// Reject values that cannot survive the storage round trip. The caller checks
// Verify observations and own data properties before reaching this boundary.
export function encode(value) {
  const bytes = JSON.stringify(value);
  requireTrue(isDeepStrictEqual(JSON.parse(bytes), value));
  return bytes;
}

// The independent operator provisions a dedicated empty checkpoint directory
// outside the database, workspace and implementer's access. Never auto-repair.
const protectedLedgers = new WeakSet();
export const protectedLedger = tx => protectedLedgers.has(tx);

export function createLedger(pool, directory, protection) {
  const reserve=createGuard(protection,directory,requireTrue);
  async function transaction(work) {
    const {scope,confirm}=await reserve();
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      await db.query('SELECT pg_advisory_xact_lock(48127653)');
      const {rows} = await db.query('SELECT * FROM public.review_receipts ORDER BY seq');
      const files = await readdir(directory);
      requireTrue(files.length === rows.length);
      let previous = '0'.repeat(64);
      const history = [];
      for (const row of rows) {
        const seq = history.length + 1;
        requireTrue(String(seq) === row.seq && row.previous === previous &&
          hash(encode([seq, previous, row.original])) === row.digest &&
          await readFile(join(directory,String(seq)), 'utf8') === row.digest);
        history.push({sequence: seq, digest: row.digest, ...JSON.parse(row.original)});
        previous = row.digest;
      }
      const head=()=>({sequence:history.length,digest:previous});
      await confirm('begin',head());
      let writing=false, uncertain=false;
      async function reconfirm() {
        try { await confirm('check',head()); }
        catch (error) { uncertain=true; throw error; }
      }
      async function append(data) {
        // A failed witness check has already quarantined this turn.
        // Never create a checkpoint for a transaction that must roll back.
        requireTrue(!writing && !uncertain);
        writing=true;
        const original = encode({...data,recovery:scope});
        const seq = history.length + 1;
        const digest = hash(encode([seq, previous, original]));
        await db.query('INSERT INTO public.review_receipts VALUES ($1,$2,$3,$4)',
          [seq, previous, original, digest]);
        // Reserve before commit. An interrupted commit leaves a mismatch,
        // never a silently usable older head.
        const file = await open(join(directory,String(seq)), 'wx', 0o600);
        try { await file.writeFile(digest); await file.sync(); }
        finally { await file.close(); }
        const event = {...JSON.parse(original), sequence: seq, digest};
        history.push(event);
        previous = digest;
        return event;
      }
      let result;
      try {
        result=await work({db,history,append,scope,confirm:reconfirm});
      } catch (error) {
        // A rejected capture with a committed suspension can terminate
        // cleanly. Never close an uncertain write or withdrawal.
        if(!writing && !uncertain && history.at(-1)?.type!=='approval') {
          await db.query('ROLLBACK');
          await confirm('finish',head());
        }
        throw error;
      }
      requireTrue(!uncertain);
      requireTrue((await db.query('COMMIT')).command==='COMMIT');
      await confirm('finish',head());
      return result;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { db.release(true); }
  }
  protectedLedgers.add(transaction);
  return transaction;
}

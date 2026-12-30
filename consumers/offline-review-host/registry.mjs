import {createPublicKey,verify} from 'node:crypto';
import {hash,requireTrue as check} from './ledger.mjs';

const positive = n => Number.isSafeInteger(n) && n > 0;
const principal = id => typeof id === 'string' && id.length > 0 && id.trim() === id;

// REQ-OFFLINE-REVIEW-003. The operator supplies three protected, read-only
// projections in the host transaction. Never source a key from the export.
// Each view must return only its current record, including any conflicts.
const query = `
  SELECT e.body,e.signature,e.digest,k.active,k.revoked,k.exporter,k.epoch,k.public_key,
         c.repository,c.version,c.receipt_digest
  FROM review_registry.latest_receipt e
  JOIN review_registry.current_exporter k USING (project)
  JOIN review_registry.confirmation c USING (project)
  WHERE e.project=$1`;

export async function registryAdmission(db,{pins,principals,worker,exportRef}) {
  check(principal(worker) && typeof exportRef === 'string' && /^[a-f0-9]{64}$/.test(exportRef));
  // Keep the transaction usable for a durable revocation on source failure.
  await db.query('SAVEPOINT registry_read');
  let rows;
  try {
    ({rows}=await db.query(query,[pins.projectId]));
  } catch (error) {
    await db.query('ROLLBACK TO SAVEPOINT registry_read');
    throw error;
  } finally {
    await db.query('RELEASE SAVEPOINT registry_read');
  }
  check(rows.length === 1);
  const r = rows[0];
  check(r.active === true && r.revoked === false && principal(r.exporter) && [worker,...Object.values(principals)].every(id =>
    principal(id) && id.toLowerCase() !== r.exporter.toLowerCase()));
  check(positive(r.epoch) && positive(r.version) && r.repository === pins.repositoryId &&
    r.digest === exportRef && r.receipt_digest === exportRef);

  // Exact signed bytes exclude extra fields and duplicate JSON keys.
  const body = JSON.stringify({schema:'offline.registry-export.v1',project:pins.projectId,
    repository:r.repository,version:r.version,exporter:r.exporter,epoch:r.epoch});
  check(r.body === body && typeof r.signature === 'string' && r.signature.length === 88);
  const signature = Buffer.from(r.signature,'base64');
  check(signature.length === 64 && signature.toString('base64') === r.signature &&
    hash(body+r.signature) === exportRef);
  check(typeof r.public_key === 'string' && r.public_key.startsWith('-----BEGIN PUBLIC KEY-----'));
  const key = createPublicKey(r.public_key);
  check(key.asymmetricKeyType === 'ed25519' && verify(null,Buffer.from(body),key,signature));
  return {body,signature:r.signature,digest:exportRef,
    keyDigest:hash(key.export({type:'spki',format:'der'}))};
}

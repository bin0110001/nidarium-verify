// Disposable installation, key authority and receipt custodian for integration tests.
// The operator supplies equivalent protected views outside this fixture.
import {generateKeyPairSync,sign} from 'node:crypto';
import {hash} from './ledger.mjs';

export async function fixtureRegistry(owner) {
  await owner.query(`
    CREATE ROLE registry_reader NOLOGIN;
    CREATE ROLE receipt_writer NOLOGIN;
    CREATE SCHEMA review_registry;
    GRANT USAGE ON SCHEMA review_registry TO review_host;
    CREATE TABLE registry(project text PRIMARY KEY,repository text,version int);
    INSERT INTO registry VALUES ('p','fixture/local',1);
    CREATE TABLE issuer(epoch int PRIMARY KEY,exporter text,public_key text);
    CREATE TABLE retired(epoch int PRIMARY KEY);
    CREATE TABLE exports(seq serial PRIMARY KEY,digest text UNIQUE,body text,signature text);
    CREATE TABLE confirmed(receipt_digest text);
    GRANT SELECT ON registry TO registry_reader;
    GRANT INSERT ON exports TO receipt_writer;
    GRANT USAGE ON SEQUENCE exports_seq_seq TO receipt_writer;
    CREATE VIEW review_registry.latest_receipt AS
      SELECT 'p'::text AS project,body,signature,digest FROM exports ORDER BY seq DESC LIMIT 1;
    CREATE VIEW review_registry.current_exporter AS
      SELECT 'p'::text AS project,i.*,true AS active,
        EXISTS(SELECT 1 FROM retired WHERE epoch=i.epoch) AS revoked
      FROM issuer i ORDER BY epoch DESC LIMIT 1;
    CREATE VIEW review_registry.confirmation AS SELECT * FROM registry CROSS JOIN confirmed;
    GRANT SELECT ON review_registry.latest_receipt,review_registry.current_exporter,
      review_registry.confirmation TO review_host;
  `);
  async function as(role,query,args=[]) {
    const db=await owner.connect();
    try {
      await db.query('BEGIN');
      await db.query('SET LOCAL ROLE '+role);
      const {rows}=await db.query(query,args);
      await db.query('COMMIT');
      return rows;
    } finally { await db.query('ROLLBACK'); db.release(); }
  }
  const keys=new Map();
  async function rotate(epoch,exporter='exporter') {
    const pair=generateKeyPairSync('ed25519');
    keys.set(epoch,pair.privateKey);
    await owner.query('INSERT INTO issuer VALUES ($1,$2,$3)',
      [epoch,exporter,pair.publicKey.export({type:'spki',format:'pem'})]);
  }
  async function issue(epoch,patch={},signer=epoch) {
    const [data]=await as('registry_reader','SELECT * FROM registry');
    const body=JSON.stringify({schema:'offline.registry-export.v1',project:data.project,
      repository:data.repository,version:data.version,exporter:'exporter',epoch,...patch});
    const signature=sign(null,Buffer.from(body),keys.get(signer)).toString('base64');
    const digest=hash(body+signature);
    await as('receipt_writer','INSERT INTO exports(digest,body,signature) VALUES ($1,$2,$3)',
      [digest,body,signature]);
    return digest;
  }
  async function confirm(ref) {
    await owner.query('DELETE FROM confirmed');
    if(ref) await owner.query('INSERT INTO confirmed VALUES ($1)',[ref]);
  }
  return {as,rotate,issue,confirm};
}

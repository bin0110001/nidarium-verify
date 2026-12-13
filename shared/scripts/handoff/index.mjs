import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const hash = text => createHash('sha256').update(text).digest('hex');
const field = (block, name) => new RegExp('^' + name + ': (.*)$', 'm').exec(block)?.[1];

function indexRequirements(sources) {
  const index = new Map();
  for (const [file, text] of Object.entries(sources)) {
    const start = [...text.matchAll(/^\[REQUIREMENT\]\s*$/gm)];
    for (const [i, match] of start.entries()) {
      const block = text.slice(match.index, start[i + 1]?.index).replace(/\n+$/, '');
      const uid = field(block, 'UID');
      if (!uid) continue;
      assert.ok(!index.has(uid), 'duplicate UID ' + uid);
      index.set(uid, {file, block});
    }
  }
  return index;
}

function oneRow(table, prefix, label) {
  const rows = table.split('\n').filter(line => line.startsWith(prefix));
  assert.equal(rows.length, 1, label);
  return rows[0];
}

// Only trusted repository configuration supplies source paths and Git object pins.
export function createHandoff(cfg) {
  function buildRoutes({sources, matrix, review}) {
    const index = indexRequirements(sources);
    return cfg.routes.map(({uid, file, acceptance, scope}) => {
      const entry = index.get(uid);
      assert.ok(entry, 'missing ' + uid);
      assert.equal(entry.file, file, 'source file ' + uid);
      const title = field(entry.block, 'TITLE');
      const statement = field(entry.block, 'STATEMENT');
      assert.ok(title && statement, 'incomplete ' + uid);
      const lines = entry.block.split('\n');
      const at = lines.indexOf('RELATIONS:');
      const relations = [];
      if (at >= 0) {
        for (const line of lines.slice(at + 1)) {
          if (!line.trim()) break;
          relations.push(line);
        }
      }
      const matrixRow = oneRow(matrix, '| ' + uid + ' |', 'matrix ' + uid);
      const cells = matrixRow.split('|').map(cell => cell.trim());
      assert.equal(cells[4], acceptance, 'acceptance ' + uid);
      assert.equal(cells[6], scope, 'scope ' + uid);
      const reviewRow = oneRow(review, '| `' + uid + '`', 'review ' + uid);
      assert.ok(reviewRow.includes(cfg.ownerMarker), 'route ' + uid);
      return {
        uid, sourceFile: file, title, statement, sourceBlockSha256: hash(entry.block),
        relations, matrixRow, reviewRowSha256: hash(reviewRow), canonicalOwner: 'nidarium',
        proposedOwner: cfg.owner, acceptance, releaseScope: scope,
        transfer: 'pinned-reference', noFulfillmentClaim: true,
      };
    });
  }

  function buildManifest(sourceRoot) {
    const git = (...args) => execFileSync('git', [
      '-c', 'safe.directory=' + sourceRoot.replaceAll('\\', '/'), '-C', sourceRoot, ...args,
    ], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
    const content = new Map();
    for (const pin of cfg.pins) {
      const ref = pin.revision + ':' + pin.path;
      assert.equal(git('rev-parse', ref).trim(), pin.object, 'pinned blob ' + pin.path);
      content.set(pin.path, git('show', ref).replace(/\r\n/g, '\n'));
    }
    const sources = Object.fromEntries(cfg.sourceFiles.map(file => [file, content.get(file)]));
    const routes = buildRoutes({sources, matrix: content.get(cfg.matrix), review: content.get(cfg.review)});
    return {schemaVersion: 1, interpretation: cfg.interpretation, pins: cfg.pins, routes};
  }

  function runIfMain(url) {
    if (!process.argv[1] || path.resolve(process.argv[1]) !== fileURLToPath(url)) return;
    const option = process.argv[2];
    if (!['--write', '--check'].includes(option)) {
      throw Error('Usage: node ' + cfg.script + ' --write|--check [source-root]');
    }
    const root = path.resolve(process.argv[3] ?? '../Nidarium');
    const content = JSON.stringify(buildManifest(root), null, 2) + '\n';
    const file = path.resolve(cfg.manifest);
    if (option === '--write') fs.writeFileSync(file, content);
    else assert.equal(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), content, 'Pinned handoff changed');
    console.log(cfg.routes.length + ' pinned canonical references');
  }

  return {buildManifest, buildRoutes, runIfMain};
}

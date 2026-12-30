#!/usr/bin/env node
// Runs the shared work tools of the Nidarium checkout beside this repository's main checkout, for this repository. REQ-WF-076
// Usage: node scripts/work-agent.js start | add-task ... | heartbeat | done "<summary>" | release "<reason>" | status
//        node scripts/work-agent.js check [<base>]     run the tests that this checkout's changes affect
//        node scripts/work-agent.js session-hook       Claude Code hook, see .claude/settings.json
// NIDARIUM_TOOLS names another Nidarium checkout.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync, spawnSync} from 'node:child_process';

const args = process.argv.slice(2);
const root = path.resolve(import.meta.dirname, '..');
const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {cwd: root, encoding: 'utf8'}).trim();
const scripts = path.join(process.env.NIDARIUM_TOOLS ?? path.resolve(common, '../../Nidarium'), 'scripts');
const command = {
  check: ['land.js', 'check', ...args.slice(1), '--repo', root],
  'session-hook': ['session-hook.js', common]
}[args[0]] ?? ['work-agent.js', ...args];

if (fs.existsSync(path.join(scripts, command[0]))) {
  const result = spawnSync(process.execPath, [path.join(scripts, command[0]), ...command.slice(1)], {stdio: 'inherit'});
  process.exitCode = result.status ?? 1;
} else {
  console.error(`The Nidarium work tools are not at ${scripts}. Set NIDARIUM_TOOLS to a Nidarium checkout.`);
  // A clone without the tools must still allow a session to edit.
  process.exitCode = args[0] === 'session-hook' ? 0 : 1;
}

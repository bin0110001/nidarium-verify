#!/usr/bin/env node
// Skill-specific entry point. Shared code lives in <bundle>/shared/scripts.
import fs from 'node:fs';

const cliUrl = new URL('../../../shared/scripts/impact/cli.js', import.meta.url);
if (!fs.existsSync(cliUrl)) {
  console.error('nidarium-verify: shared/scripts is missing next to skills/. ' +
    'The skill was copied without its shared code; install shared/ and skills/ together from the Verify repository, side by side.');
  process.exit(1);
}
const {runCli} = await import(cliUrl);

runCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error) => {
  console.error(`nidarium-verify: ${error.message}`);
  process.exitCode = 1;
});

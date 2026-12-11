#!/usr/bin/env node
import {runCli} from './impact/cli.js';

runCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error) => {
  console.error(`nidarium-verify: ${error.message}`);
  process.exitCode = 1;
});

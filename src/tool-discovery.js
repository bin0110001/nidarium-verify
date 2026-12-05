import os from 'node:os';
import path from 'node:path';
import {probe} from './command-check.js';

// The caller owns check selection and policy; this preserves the local runner's candidate order.
export function findCargo({env = process.env, platform = process.platform, home = os.homedir(), probeCommand = probe} = {}) {
  const binary = platform === 'win32' ? 'cargo.exe' : 'cargo';
  const homes = [env.CARGO_HOME, path.join(home, '.cargo')].filter(Boolean);
  for (const command of [env.CARGO, 'cargo', ...homes.map((dir) => path.join(dir, 'bin', binary))]) {
    if (command && probeCommand(command, ['--version'], {timeout: 30000}).status === 0) return command;
  }
  return null;
}

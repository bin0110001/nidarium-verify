import os from 'node:os';
import {gitVersion} from './git.js';
import {findPython} from './python.js';

export function toolchainIdentity({root, config, env = process.env}) {
  const python = findPython({root, config, env});
  return {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    os_release: os.release(),
    git: gitVersion(root),
    python: python
      ? {available: true, command: python.command, args: python.args, version: python.version, source: python.source}
      : {available: false, command: null, args: [], version: null, source: null}
  };
}

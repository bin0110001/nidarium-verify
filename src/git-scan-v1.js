// Git traversal mechanics; the caller owns path selection, classification and release policy.
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {RULES,redact,scanText} from './repository-scan.js';
const runGit=(root,args,max=256*1024*1024)=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:max});

export function scanTrackedRepository({root=process.cwd(),skip=()=>false}={}) {
  const git = args => runGit(root,args);
  const findings = [];
  const files = git(['ls-files', '-z']).split('\0').filter(Boolean);
  const envFiles = files.filter((f) => /(^|\/)\.env(\.|$)/.test(f) && !/example|sample|template/i.test(f));
  for (const f of envFiles) findings.push({rule: 'tracked-env-file', where: f, sample: ''});
  let scanned = 0;
  for (const f of files) {
    if (skip(f) || !fs.existsSync(path.join(root,f))) continue;
    const buffer = fs.readFileSync(path.join(root,f));
    if (buffer.includes(0)) continue;
    scanText(f, buffer.toString('utf8'), findings);
    scanned++;
  }
  return {scanned, findings};
}

export function scanRepositoryHistory({root=process.cwd()}={}) {
  const git = (args,max) => runGit(root,args,max);
  const findings = [];
  const log = git(['log', '--all', '-p', '--no-color', '--format=commit %H', '-U0', '--', '.', ':(exclude)package-lock.json'], 1024 * 1024 * 1024);
  let commit = '', file = '';
  const added = new Map();
  for (const line of log.split('\n')) {
    if (line.startsWith('commit ')) { commit = line.slice(7, 19); continue; }
    if (line.startsWith('+++ ')) { file = line.slice(6); continue; }
    if (line.startsWith('+') && !line.startsWith('+++')) {
      for (const [rule, re] of RULES) {
        const match = re.exec(line);
        if (match) added.set(`${rule}|${file}|${match[0]}`, {rule, where: `${commit}:${file}`, sample: redact(match[0])});
      }
    }
  }
  findings.push(...added.values());
  return {commits: git(['rev-list', '--all', '--count']).trim(), findings};
}


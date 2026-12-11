import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DEFAULT_CONFIG_NAMES, loadConfig} from './config.js';
import {UsageError} from './errors.js';
import {EXIT, exitCodeForStatus, planVerification, runVerification} from './engine.js';
import {verifyEvidenceFile} from './evidence.js';
import {assertRepositoryRoot} from './git.js';
import {addChangedPathsToDiscovery, discoverProject} from './discovery.js';
import {githubStatusPayload, reportGithubStatus} from './github.js';
import {buildBaselineGraph, buildGraph} from './graph.js';
import {formatExplain, formatPlan, formatRun} from './report.js';
import {resolveScope} from './scopes.js';
import {explainFile} from './selector.js';
import {normalizeRelative} from './util.js';

export const VERSION = '0.13.0';

const HELP = `nidarium-verify ${VERSION}

Usage:
  nidarium-verify plan [scope] [options]
  nidarium-verify run [scope] [options]
  nidarium-verify explain --file FILE [options]
  nidarium-verify verify-evidence --evidence FILE [options]
  nidarium-verify report-github --evidence FILE --repository OWNER/REPO --sha SHA [options]

Comparison scope (choose one; default --working-tree):
  --working-tree           staged, unstaged and untracked changes against HEAD
  --base REF               delivery changes from merge-base(REF, HEAD) plus working tree
  --commit FROM..TO        changes between two commits
  --incremental            changes since the last successful verification snapshot

Selection and execution:
  --mode affected|smoke|full   selection mode (default from configuration)
  --timeout SECONDS            execution timeout override
  --root DIR                   repository root (default: current directory)
  --config FILE                versioned configuration file
  --report FILE                evidence output path
  --no-report                  do not write evidence
  --format human|json          output format (--json is an alias)
  --signing-key-env NAME       sign evidence with an HMAC key from NAME

Evidence and reporting:
  --require-delivery           reject incremental or working-tree evidence
  --require-trusted            require a valid evidence signature
  --repository OWNER/REPO     GitHub repository
  --sha SHA                    commit to bind the status to
  --context NAME               status context (default: nidarium-verify)
  --target-url URL             status details link
  --token-env NAME             token environment variable (default: GITHUB_TOKEN)
  --api-url URL                GitHub API base URL
  --dry-run                    print the status payload without sending it

Exit codes:
  0 success or no tests required   1 internal error
  2 no tests discovered            3 selected tests failed
  4 invalid configuration/usage    5 incomplete execution
  6 stale evidence or workspace
`;

const VALUE_OPTIONS = new Set([
  'root', 'config', 'base', 'commit', 'mode', 'format', 'report', 'timeout',
  'signing-key-env', 'file', 'evidence', 'repository', 'sha', 'context',
  'api-url', 'token-env', 'target-url'
]);

const FLAG_OPTIONS = new Set([
  'working-tree', 'incremental', 'no-report', 'require-delivery', 'require-trusted',
  'dry-run', 'help', 'version', 'json', 'full', 'smoke'
]);

function camel(name) {
  return name.replace(/-([a-z])/g, (_, character) => character.toUpperCase());
}

export function parseArgs(argv) {
  let command = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'help';
  let index = argv[0] && !argv[0].startsWith('-') ? 1 : 0;
  const options = {format: 'human'};
  while (index < argv.length) {
    const token = argv[index++];
    if (!token.startsWith('--')) throw new UsageError(`Unexpected argument "${token}"`);
    let name = token.slice(2);
    let value = null;
    const equals = name.indexOf('=');
    if (equals >= 0) {
      value = name.slice(equals + 1);
      name = name.slice(0, equals);
    }
    if (name === 'help') {
      command = 'help';
      continue;
    }
    if (name === 'version') {
      command = 'version';
      continue;
    }
    if (name === 'json') {
      options.format = 'json';
      continue;
    }
    if (name === 'full') {
      options.mode = 'full';
      continue;
    }
    if (name === 'smoke') {
      options.mode = 'smoke';
      continue;
    }
    if (!VALUE_OPTIONS.has(name) && !FLAG_OPTIONS.has(name)) throw new UsageError(`Unknown option "--${name}"`);
    if (FLAG_OPTIONS.has(name)) {
      if (value !== null) throw new UsageError(`--${name} does not take a value`);
      options[camel(name)] = true;
      continue;
    }
    if (value === null) {
      if (index >= argv.length || argv[index].startsWith('--')) throw new UsageError(`--${name} needs a value`);
      value = argv[index++];
    }
    options[camel(name)] = value;
  }
  if (!['plan', 'run', 'explain', 'verify-evidence', 'report-github', 'help', 'version'].includes(command)) {
    throw new UsageError(`Unknown command "${command}"`);
  }
  if (options.mode && !['affected', 'smoke', 'full'].includes(options.mode)) throw new UsageError('--mode must be affected, smoke or full');
  if (!['human', 'json'].includes(options.format)) throw new UsageError('--format must be human or json');
  if (options.timeout !== undefined) {
    const seconds = Number(options.timeout);
    if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new UsageError('--timeout must be a positive integer number of seconds');
    options.timeout = seconds;
  }
  if (options.workingTree && (options.base || options.commit || options.incremental)) throw new UsageError('--working-tree cannot be combined with another scope');
  return {command, options};
}

function signingKey(options, env) {
  if (!options.signingKeyEnv) return null;
  const key = env[options.signingKeyEnv];
  if (!key) throw new UsageError(`Environment variable ${options.signingKeyEnv} is empty or missing`);
  return key;
}

function print(value, format) {
  process.stdout.write(format === 'json' ? `${JSON.stringify(value, null, 2)}\n` : value);
}

function printError(error, format) {
  const message = `nidarium-verify: ${error.message}`;
  if (format === 'json') process.stdout.write(`${JSON.stringify({error: error.message, exit_code: error.exitCode ?? 1}, null, 2)}\n`);
  else process.stderr.write(`${message}\n`);
}

function explainCommand(root, options) {
  if (!options.file) throw new UsageError('explain needs --file');
  const file = normalizeRelative(options.file);
  if (file.startsWith('/') || file.split('/').includes('..')) throw new UsageError('--file must be repository-relative');
  const config = loadConfig(root, options.config);
  assertRepositoryRoot(root);
  let scope = null;
  try {
    scope = resolveScope({root, options: {}});
  } catch {
    scope = null;
  }
  const discovery = discoverProject(root, config);
  if (scope) addChangedPathsToDiscovery(discovery, scope.changes);
  const graph = buildGraph({root, discovery, config});
  const baseline = scope && options.base ? buildBaselineGraph({root, revision: resolveScope({root, options: {base: options.base}}).baseRevision, discovery, config}) : null;
  return explainFile({file, config, discovery, graph, baseline});
}

export async function runCli(argv, {cwd = process.cwd(), env = process.env} = {}) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    printError(error, 'human');
    if (error instanceof UsageError) process.stdout.write(HELP);
    return error.exitCode ?? EXIT.ERROR;
  }
  const {command, options} = parsed;
  if (command === 'help') {
    process.stdout.write(HELP);
    return EXIT.OK;
  }
  if (command === 'version') {
    process.stdout.write(`${VERSION}\n`);
    return EXIT.OK;
  }
  const root = path.resolve(cwd, options.root ?? '.');
  try {
    if (command === 'plan') {
      const plan = planVerification({root, configPath: options.config, options, env});
      print(options.format === 'json' ? plan : formatPlan(plan), options.format);
      return EXIT.OK;
    }
    if (command === 'run') {
      if (options.report && options.noReport) throw new UsageError('--report and --no-report cannot be combined');
      const key = signingKey(options, env);
      const result = runVerification({
        root,
        configPath: options.config,
        options,
        env,
        report: options.report ?? null,
        noReport: Boolean(options.noReport),
        signingKey: key
      });
      print(options.format === 'json' ? result.evidence : formatRun(result), options.format);
      return exitCodeForStatus(result.evidence.verification_status);
    }
    if (command === 'explain') {
      const result = explainCommand(root, {...options, base: options.base ?? null});
      print(options.format === 'json' ? result : formatExplain(result), options.format);
      return EXIT.OK;
    }
    if (command === 'verify-evidence') {
      if (!options.evidence) throw new UsageError('verify-evidence needs --evidence');
      const config = options.config || DEFAULT_CONFIG_NAMES.some((name) => fs.existsSync(path.join(root, name)))
        ? loadConfig(root, options.config)
        : null;
      const result = verifyEvidenceFile({
        file: path.resolve(cwd, options.evidence),
        root,
        config,
        requireDelivery: Boolean(options.requireDelivery),
        signingKey: signingKey(options, env),
        requireTrusted: Boolean(options.requireTrusted)
      });
      print(options.format === 'json'
        ? {valid: result.valid, reasons: result.reasons, content_digest: result.current_digest}
        : `${result.valid ? 'VALID' : 'INVALID'} ${options.evidence}${result.reasons.length ? `\n${result.reasons.join('\n')}` : ''}\n`, options.format);
      return result.valid ? EXIT.OK : EXIT.STALE;
    }
    if (command === 'report-github') {
      if (!options.evidence || !options.repository || !options.sha) throw new UsageError('report-github needs --evidence, --repository and --sha');
      const key = signingKey(options, env);
      const preliminary = JSON.parse(fs.readFileSync(path.resolve(cwd, options.evidence), 'utf8'));
      const passing = preliminary.verification_status === 'passed' || preliminary.verification_status === 'no-tests-required';
      if (passing && !key && !options.dryRun) {
        throw new UsageError('Refusing to report a passing required check without a signing key for trusted evidence');
      }
      const verified = verifyEvidenceFile({
        file: path.resolve(cwd, options.evidence),
        root,
        requireDelivery: Boolean(options.requireDelivery),
        signingKey: key,
        requireTrusted: passing && !options.dryRun
      });
      if (!verified.valid) throw new UsageError(`Refusing to report invalid evidence: ${verified.reasons.join('; ')}`);
      if (passing && !verified.evidence.signature && !options.dryRun) {
        throw new UsageError('Refusing to report a passing required check from unsigned local evidence');
      }
      const payload = githubStatusPayload(verified.evidence, {context: options.context ?? 'nidarium-verify', targetUrl: options.targetUrl ?? null});
      if (options.dryRun) {
        print(options.format === 'json' ? payload : `${JSON.stringify(payload, null, 2)}\n`, options.format);
        return EXIT.OK;
      }
      const tokenName = options.tokenEnv ?? 'GITHUB_TOKEN';
      const token = env[tokenName];
      if (!token) throw new UsageError(`Environment variable ${tokenName} is empty or missing`);
      await reportGithubStatus(payload, {
        repository: options.repository,
        sha: options.sha,
        token,
        apiUrl: options.apiUrl ?? 'https://api.github.com'
      });
      print(options.format === 'json' ? payload : `Reported ${payload.state} to ${options.repository}@${options.sha}\n`, options.format);
      return EXIT.OK;
    }
    throw new UsageError(`Unknown command ${command}`);
  } catch (error) {
    printError(error, options.format);
    return error.exitCode ?? EXIT.ERROR;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}

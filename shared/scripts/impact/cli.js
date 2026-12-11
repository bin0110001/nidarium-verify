import fs from 'node:fs';
import path from 'node:path';
import {DEFAULT_CONFIG_NAMES, loadConfig} from './config.js';
import {UsageError} from './errors.js';
import {EXIT, exitCodeForStatus, planVerification, runVerification} from './engine.js';
import {verifyEvidenceFile} from './evidence.js';
import {assertRepositoryRoot} from './git.js';
import {discoverProject} from './discovery.js';
import {buildGraph} from './graph.js';
import {formatInit, initProject} from './init.js';
import {diagnose, formatDoctor} from './doctor.js';
import {formatExplain, formatPlan, formatRun} from './report.js';
import {explainFile} from './selector.js';
import {isSafeRelative, normalizeRelative} from './util.js';

export const VERSION = '0.19.0';

const HELP = `nidarium-verify ${VERSION}

Usage:
  nidarium-verify init [options]
  nidarium-verify doctor [options]
  nidarium-verify plan [scope] [options]
  nidarium-verify run [scope] [options]
  nidarium-verify explain --file FILE [options]
  nidarium-verify verify-evidence --evidence FILE [options]

Comparison scope (choose one; default --working-tree):
  --working-tree           staged, unstaged and untracked changes against HEAD
  --base REF               delivery changes from merge-base(REF, HEAD) plus working tree
  --incremental            changes since the last successful verification snapshot

Selection and execution:
  --mode affected|smoke|full   selection mode (default from configuration)
  --timeout SECONDS            execution timeout override
  --root DIR                   repository root (default: current directory)
  --config FILE                versioned configuration file
  --report FILE                evidence output path
  --no-report                  do not write evidence
  --format human|json          output format

Setup:
  --force                      replace an existing configuration (init only)

Evidence:
  --require-delivery           reject incremental or working-tree evidence

Exit codes:
  0 success or no tests required   1 internal error
  2 no tests discovered            3 selected tests failed
  4 invalid configuration/usage    5 incomplete execution
  6 stale evidence or workspace
`;

const VALUE_OPTIONS = new Set(['root', 'config', 'base', 'mode', 'format', 'report', 'timeout', 'file', 'evidence']);
const FLAG_OPTIONS = new Set(['working-tree', 'incremental', 'no-report', 'require-delivery', 'force', 'help', 'version']);
const COMMANDS = ['init', 'doctor', 'plan', 'run', 'explain', 'verify-evidence', 'help', 'version'];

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
    if (name === 'help' || name === 'version') {
      command = name;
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
  if (!COMMANDS.includes(command)) throw new UsageError(`Unknown command "${command}"`);
  if (options.mode && !['affected', 'smoke', 'full'].includes(options.mode)) throw new UsageError('--mode must be affected, smoke or full');
  if (!['human', 'json'].includes(options.format)) throw new UsageError('--format must be human or json');
  if (options.timeout !== undefined) {
    const seconds = Number(options.timeout);
    if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new UsageError('--timeout must be a positive integer number of seconds');
    options.timeout = seconds;
  }
  if (options.workingTree && (options.base || options.incremental)) throw new UsageError('--working-tree cannot be combined with another scope');
  if (options.force && command !== 'init') throw new UsageError('--force is only valid for init');
  return {command, options};
}

function print(value, format) {
  process.stdout.write(format === 'json' ? `${JSON.stringify(value, null, 2)}\n` : value);
}

function printError(error, format) {
  if (format === 'json') process.stdout.write(`${JSON.stringify({error: error.message, exit_code: error.exitCode ?? 1}, null, 2)}\n`);
  else process.stderr.write(`nidarium-verify: ${error.message}\n`);
}

function explainCommand(root, options) {
  if (!options.file) throw new UsageError('explain needs --file');
  const file = normalizeRelative(options.file);
  if (!isSafeRelative(file)) throw new UsageError('--file must be repository-relative');
  const config = loadConfig(root, options.config);
  assertRepositoryRoot(root);
  const discovery = discoverProject(root, config);
  return explainFile({file, config, discovery, graph: buildGraph({root, discovery, config})});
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
    if (command === 'init') {
      const result = initProject({root, target: options.config ?? null, force: Boolean(options.force)});
      print(options.format === 'json' ? {schema: 'nidarium-verify-init/v1', ...result} : formatInit(result), options.format);
      return EXIT.OK;
    }
    if (command === 'doctor') {
      const result = diagnose({root, configPath: options.config ?? null, env});
      print(options.format === 'json' ? result : formatDoctor(result), options.format);
      return result.exit_code;
    }
    if (command === 'plan') {
      const plan = planVerification({root, configPath: options.config, options, env});
      print(options.format === 'json' ? plan : formatPlan(plan), options.format);
      return EXIT.OK;
    }
    if (command === 'run') {
      if (options.report && options.noReport) throw new UsageError('--report and --no-report cannot be combined');
      const result = runVerification({
        root,
        configPath: options.config,
        options,
        env,
        report: options.report ?? null,
        noReport: Boolean(options.noReport)
      });
      print(options.format === 'json' ? result.evidence : formatRun(result), options.format);
      return exitCodeForStatus(result.evidence.verification_status);
    }
    if (command === 'explain') {
      const result = explainCommand(root, options);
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
        requireDelivery: Boolean(options.requireDelivery)
      });
      print(options.format === 'json'
        ? {valid: result.valid, reasons: result.reasons, content_digest: result.current_digest}
        : `${result.valid ? 'VALID' : 'INVALID'} ${options.evidence}${result.reasons.length ? `\n${result.reasons.join('\n')}` : ''}\n`, options.format);
      return result.valid ? EXIT.OK : EXIT.STALE;
    }
    throw new UsageError(`Unknown command ${command}`);
  } catch (error) {
    printError(error, options.format);
    return error.exitCode ?? EXIT.ERROR;
  }
}

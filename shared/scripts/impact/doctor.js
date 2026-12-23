import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {loadConfig} from './config.js';
import {loadCoverageMap} from './coverage.js';
import {discoverProject} from './discovery.js';
import {EXIT} from './engine.js';
import {evidenceConfigFor, evidenceToolDrift, toolDriftDetail} from './evidence.js';
import {assertRepositoryRoot, contentDigest, gitVersion, headCommit} from './git.js';
import {loadGraphifyEdges} from './graphify.js';
import {historyPath, readHistory} from './history.js';
import {inspectRunLock} from './lock.js';
import {findPython} from './python.js';
import {loadRegressionCases} from './regression.js';
import {unsupportedStagedAdapters} from './providers.js';
import {resolveNodeTool} from './runner.js';
import {stagedDigest} from './staged-snapshot.js';
import {findCargo} from '../tool-discovery.js';
import {toolVersionMismatchDetail, toolVersionMismatches} from './toolchain.js';
import {normalizeRelative} from './util.js';

const DOCTOR_SCHEMA = 'nidarium-verify-doctor/v1';

function check(status, name, detail) {
  return {status, name, detail};
}

function gitIgnored(root, relative) {
  const result = spawnSync('git', ['-C', root, 'check-ignore', '-q', '--', relative], {encoding: 'utf8'});
  return result.status === 0;
}

export function diagnose({root, configPath = null, env = process.env, providers = null}) {
  const checks = [];
  const nodeVersion = process.versions.node;
  const nodeMajor = Number(nodeVersion.split('.')[0]);
  checks.push(nodeMajor >= 22
    ? check('ok', 'node', nodeVersion)
    : check('warn', 'node', `${nodeVersion}; version 22 or newer is required`));

  const git = gitVersion(root);
  checks.push(git ? check('ok', 'git', git) : check('error', 'git', 'git was not found or did not run'));

  try {
    assertRepositoryRoot(root);
    const head = headCommit(root);
    checks.push(check('ok', 'repository', `${root} @ ${head.slice(0, 12)}`));
  } catch (error) {
    checks.push(check('error', 'repository', error.message));
  }

  let config = null;
  try {
    config = loadConfig(root, configPath);
    const relative = normalizeRelative(path.relative(root, config.configPath));
    checks.push(check('ok', 'configuration', `${relative} (${config.components.length} component(s))`));
  } catch (error) {
    checks.push(check('error', 'configuration', error.message));
  }

  if (config) {
    try {
      const discovery = discoverProject(root, config);
      for (const component of discovery.components) {
        checks.push(component.testFiles.length > 0
          ? check('ok', `component:${component.id}`, `${component.testFiles.length} test file(s), adapter ${component.adapter}`)
          : check('warn', `component:${component.id}`, `no test file matches ${component.tests.join(', ')}`));
      }
    } catch (error) {
      checks.push(check('error', 'discovery', error.message));
    }

    const expectedTools = Object.keys(config.tool_versions);
    if (expectedTools.length > 0) {
      const mismatches = toolVersionMismatches({root, config, env});
      checks.push(mismatches.length === 0
        ? check('ok', 'tool-versions', `${expectedTools.length} expected tool version(s) match`)
        : check('warn', 'tool-versions', mismatches.map(toolVersionMismatchDetail).join('; ')));
    }

    const configuredAdapters = [...new Set(config.components.map((component) => component.adapter))].sort();
    const unsupported = unsupportedStagedAdapters(configuredAdapters, providers);
    checks.push(unsupported.length === 0
      ? check('ok', 'staged-adapters', `${configuredAdapters.join(', ')} support staged runs`)
      : check('warn', 'staged-adapters', `${unsupported.join(', ')} do not support staged runs; run --staged and pre-commit will fail with exit code 4`));

    // An adapter that writes files the repository does not ignore changes the
    // workspace digest during a run, and the run can then fail as stale.
    for (const component of config.components) {
      if (!['cargo', 'godot'].includes(component.adapter) || !component.project) continue;
      const directory = path.posix.dirname(component.project);
      const prefix = directory === '.' ? '' : `${directory}/`;
      const artifacts = component.adapter === 'cargo'
        ? [`${prefix}Cargo.lock`, `${prefix}target/`]
        : [`${prefix}.godot/`];
      const missing = artifacts.filter((file) => !gitIgnored(root, file));
      if (missing.length > 0) {
        checks.push(check('warn', `ignore:${component.id}`, `${missing.join(', ')} not ignored; a run changes the workspace and can report stale-workspace`));
      }
    }

    if (config.components.some((component) => component.adapter === 'pytest') || config.execution.python) {
      const python = findPython({root, config, env});
      checks.push(python
        ? check('ok', 'python', `${python.version} (${python.command})`)
        : check('warn', 'python', 'no interpreter found; pytest components will report incomplete execution'));
    }

    const godotComponents = config.components.filter((component) => component.adapter === 'godot');
    if (godotComponents.length > 0) {
      const configured = config.execution.godot;
      const command = configured?.[0] ?? env.GODOT ?? 'godot';
      const probe = spawnSync(command, [...(configured?.slice(1) ?? []), '--version'], {encoding: 'utf8', timeout: 30000});
      checks.push(probe.status === 0
        ? check('ok', 'godot', String(probe.stdout).trim())
        : check('warn', 'godot', `${command} did not run; Godot components will report incomplete execution`));
      for (const component of godotComponents) {
        const projectDirectory = path.dirname(path.join(root, component.project));
        checks.push(fs.existsSync(path.join(root, component.project))
          ? check('ok', `godot:${component.id}`, component.project)
          : check('error', `godot:${component.id}`, `project file not found: ${component.project}`));
        if (fs.existsSync(path.join(root, component.project))) {
          checks.push(fs.existsSync(path.join(projectDirectory, 'addons/gdUnit4/bin/GdUnitCmdTool.gd'))
            ? check('ok', `gdunit:${component.id}`, 'addons/gdUnit4/bin/GdUnitCmdTool.gd')
            : check('error', `gdunit:${component.id}`, 'GdUnit4 command tool not found under the project'));
        }
      }
    }

    const cargoComponents = config.components.filter((component) => component.adapter === 'cargo');
    if (cargoComponents.length > 0) {
      const configured = config.execution.cargo;
      const cargo = configured?.[0] ?? findCargo({env});
      checks.push(cargo
        ? check('ok', 'cargo', configured ? configured.join(' ') : cargo)
        : check('warn', 'cargo', 'cargo was not found; Rust components will report incomplete execution'));
      for (const component of cargoComponents) {
        checks.push(fs.existsSync(path.join(root, component.project))
          ? check('ok', `cargo:${component.id}`, component.project)
          : check('error', `cargo:${component.id}`, `manifest not found: ${component.project}`));
      }
    }

    const dotnetComponents = config.components.filter((component) => component.adapter === 'dotnet');
    if (dotnetComponents.length > 0) {
      const command = config.execution.dotnet?.[0] ?? env.NIDARIUM_VERIFY_DOTNET ?? 'dotnet';
      const probe = spawnSync(command, [...(config.execution.dotnet?.slice(1) ?? []), '--version'], {encoding: 'utf8', timeout: 30000});
      checks.push(probe.status === 0
        ? check('ok', 'dotnet', `SDK ${String(probe.stdout).trim()}`)
        : check('warn', 'dotnet', `${command} did not run; .NET components will report incomplete execution`));
      for (const component of dotnetComponents) {
        checks.push(fs.existsSync(path.join(root, component.project))
          ? check('ok', `dotnet:${component.id}`, component.project)
          : check('error', `dotnet:${component.id}`, `project file not found: ${component.project}`));
      }
    }

    for (const [name, packageName] of [['vitest', 'vitest'], ['jest', 'jest'], ['playwright', '@playwright/test']]) {
      if (!config.components.some((component) => component.adapter === name)) continue;
      checks.push(resolveNodeTool(root, packageName)
        ? check('ok', name, `node_modules/${packageName}`)
        : check('warn', name, `node_modules/${packageName} is not installed; components will report incomplete execution`));
    }
  }

  const lock = inspectRunLock(root);
  if (lock) {
    const relative = normalizeRelative(path.relative(root, lock.file));
    checks.push(lock.alive
      ? check('ok', 'run-lock', `${relative} is held (${lock.holder}); a run now stops with exit code 6`)
      : check('warn', 'run-lock', `${relative} is stale (${lock.holder}); the next run reclaims it`));
  }

  if (fs.existsSync(historyPath(root))) {
    const history = readHistory(root);
    checks.push(history.skipped > 0
      ? check('warn', 'history', `${history.path} (${history.total} run(s), ${history.skipped} unreadable line(s) skipped)`)
      : check('ok', 'history', `${history.path} (${history.total} run(s))`));
  }

  for (const [name, file, count] of [
    ['coverage-map', 'coverage-map.json', (data) => `${data.tests.size} test(s)`],
    ['graphify', 'graphify-edges.json', (data) => `${data.edges} edge(s)`],
    ['regression', 'regression-cases.json', (data) => `${data.cases.length} case(s)`]
  ]) {
    const relative = `.nidarium-verify/${file}`;
    const filePath = path.join(root, '.nidarium-verify', file);
    if (!fs.existsSync(filePath)) continue;
    try {
      const data = name === 'coverage-map' ? loadCoverageMap(root)
        : name === 'graphify' ? loadGraphifyEdges(root)
          : loadRegressionCases(root);
      checks.push(check('ok', name, `${relative} (${count(data)})`));
    } catch (error) {
      checks.push(check('warn', name, `${relative}: ${error.message}`));
    }
  }

  const toolDriftDetails = [];
  let toolDriftChecked = false;
  for (const [name, file] of [['evidence', 'evidence.json'], ['staged-evidence', 'evidence-staged.json'], ['snapshot', 'snapshot.json']]) {
    const relative = `.nidarium-verify/${file}`;
    const filePath = path.join(root, '.nidarium-verify', file);
    if (!fs.existsSync(filePath)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const isEvidence = name === 'evidence' || name === 'staged-evidence';
      const detail = isEvidence
        ? `status ${data.verification_status ?? 'unknown'}`
        : `HEAD ${String(data.head ?? 'unknown').slice(0, 12)}`;
      checks.push(check('ok', name, `${relative} (${detail})`));
      if (isEvidence) {
        // A Git failure is already reported by the repository check.
        const staged = data.snapshot?.kind === 'staged-index';
        let current = null;
        try {
          current = staged ? stagedDigest(root) : contentDigest(root).digest;
        } catch {}
        if (current && data.workspace?.content_digest !== current) {
          checks.push(check('warn', name === 'evidence' ? 'stale-evidence' : 'stale-staged-evidence', staged
            ? `${relative} is stale: the staged index changed since it was written`
            : `${relative} is stale: the workspace changed since it was written`));
        }
        const driftConfig = evidenceConfigFor(data, {root, config});
        if (driftConfig) {
          toolDriftChecked = true;
          for (const entry of evidenceToolDrift(data, {root, config: driftConfig, env})) {
            toolDriftDetails.push(`${relative}: ${toolDriftDetail(entry)}`);
          }
        }
      }
    } catch {
      checks.push(check('warn', name, `${relative} is not valid JSON`));
    }
  }
  if (toolDriftChecked) {
    checks.push(toolDriftDetails.length === 0
      ? check('ok', 'tool-drift', 'resolved tools match recorded evidence')
      : check('warn', 'tool-drift', toolDriftDetails.join('; ')));
  }

  const errors = checks.filter((entry) => entry.status === 'error').length;
  const warnings = checks.filter((entry) => entry.status === 'warn').length;
  return {
    schema: DOCTOR_SCHEMA,
    status: errors > 0 ? 'error' : warnings > 0 ? 'warnings' : 'ok',
    root,
    checks,
    errors,
    warnings,
    exit_code: errors > 0 ? EXIT.CONFIG : EXIT.OK
  };
}

export function formatDoctor(result) {
  const lines = ['nidarium-verify doctor', ''];
  for (const entry of result.checks) lines.push(`${entry.status.padEnd(5)} ${entry.name.padEnd(20)} ${entry.detail}`);
  lines.push('', `Result: ${result.status} (${result.errors} error(s), ${result.warnings} warning(s))`);
  return `${lines.join('\n')}\n`;
}

#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const { auditSteamBuild } = require('./index');
const { render } = require('./render');
const pkg = require('../package.json');

const HELP = `steam-depot-ready — audit SteamPipe build scripts before you upload

Usage:
  steam-depot-ready <app_build_*.vdf> [options]

Options:
  --format terminal|json|markdown   Output format (default terminal)
  --output <file>                   Write to a file instead of stdout
  --strict                          Exit 1 on warnings as well as errors
  --min-score <n>                   Exit 1 if the score is below n (0-100)
  --help                            Show this help
  --version                         Show version

Exit codes: 0 = clean, 1 = findings failed the gate, 2 = usage or input error.
Read-only: nothing is uploaded, no Steam login is used, no file is modified.
`;

function main(argv) {
  const args = argv.slice(2);
  let target = null;
  let format = 'terminal';
  let output = null;
  let strict = false;
  let minScore = null;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') { process.stdout.write(HELP); return 0; }
    if (arg === '--version' || arg === '-v') { process.stdout.write(`${pkg.version}\n`); return 0; }
    if (arg === '--strict') { strict = true; continue; }
    if (arg === '--format') {
      format = args[++i];
      if (!['terminal', 'json', 'markdown'].includes(format)) {
        process.stderr.write(`Unknown format: ${format}\n`);
        return 2;
      }
      continue;
    }
    if (arg === '--output') { output = args[++i]; continue; }
    if (arg === '--min-score') {
      minScore = Number(args[++i]);
      if (!Number.isFinite(minScore) || minScore < 0 || minScore > 100) {
        process.stderr.write('--min-score must be a number between 0 and 100\n');
        return 2;
      }
      continue;
    }
    if (arg.startsWith('-')) {
      process.stderr.write(`Unknown option: ${arg}\n\n${HELP}`);
      return 2;
    }
    if (target !== null) {
      process.stderr.write('Pass exactly one app_build script.\n');
      return 2;
    }
    target = arg;
  }

  if (!target) {
    process.stderr.write(HELP);
    return 2;
  }
  if (!fs.existsSync(target)) {
    process.stderr.write(`No such file: ${target}\n`);
    return 2;
  }

  const result = auditSteamBuild(target);
  const text = render(result, format);
  if (output) fs.writeFileSync(output, `${text}\n`);
  else process.stdout.write(`${text}\n`);

  if (result.summary.errors > 0) return 1;
  if (strict && result.summary.warnings > 0) return 1;
  if (minScore !== null && result.score < minScore) return 1;
  return 0;
}

if (require.main === module) {
  process.exitCode = main(process.argv);
}

module.exports = { main };

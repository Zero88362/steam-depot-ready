'use strict';

const { formatBytes } = require('./index');

function renderTerminal(result) {
  const lines = [];
  lines.push(`Steam depot audit: ${result.appBuildPath}`);
  lines.push(`AppID: ${result.appId ?? '(invalid)'}  Desc: ${result.description ?? '(none)'}  SetLive: ${result.setLive ?? '(none)'}  Preview: ${result.preview ? 'on' : 'off'}`);
  lines.push('');
  for (const depot of result.depots) {
    lines.push(`Depot ${depot.id} [${depot.script}]: ${depot.files.length} files, ${formatBytes(depot.bytes)}`);
    for (const file of depot.files.slice(0, 20)) {
      lines.push(`  ${file.path} (${formatBytes(file.bytes)})`);
    }
    if (depot.files.length > 20) lines.push(`  … and ${depot.files.length - 20} more`);
  }
  lines.push('');
  if (result.findings.length === 0) {
    lines.push('No findings. This build script looks ready to upload.');
  } else {
    for (const finding of result.findings) {
      const label = finding.level.toUpperCase().padEnd(7);
      lines.push(`${label} [${finding.code}] ${finding.message}`);
    }
  }
  lines.push('');
  lines.push(`Score: ${result.score}/100 — ${result.summary.errors} errors, ${result.summary.warnings} warnings, ${result.summary.infos} notes; ${result.summary.files} files, ${formatBytes(result.summary.bytes)} total`);
  return lines.join('\n');
}

function renderMarkdown(result) {
  const lines = [];
  lines.push('# Steam depot audit');
  lines.push('');
  lines.push(`- App build script: \`${result.appBuildPath}\``);
  lines.push(`- AppID: ${result.appId ?? '(invalid)'}`);
  lines.push(`- Score: **${result.score}/100** (${result.summary.errors} errors, ${result.summary.warnings} warnings)`);
  lines.push('');
  lines.push('| Depot | Script | Files | Size |');
  lines.push('| --- | --- | ---: | ---: |');
  for (const depot of result.depots) {
    lines.push(`| ${depot.id} | \`${depot.script}\` | ${depot.files.length} | ${formatBytes(depot.bytes)} |`);
  }
  lines.push('');
  if (result.findings.length === 0) {
    lines.push('No findings. This build script looks ready to upload.');
  } else {
    lines.push('## Findings');
    lines.push('');
    for (const finding of result.findings) {
      lines.push(`- **${finding.level}** \`${finding.code}\` — ${finding.message}`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

function render(result, format) {
  if (format === 'json') return JSON.stringify(result, null, 2);
  if (format === 'markdown') return renderMarkdown(result);
  return renderTerminal(result);
}

module.exports = { render, renderTerminal, renderMarkdown };

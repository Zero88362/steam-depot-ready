'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { auditSteamBuild, parseVdf } = require('../src/index');

const CLI = path.join(__dirname, '..', 'src', 'cli.js');
const EXAMPLE = path.join(__dirname, '..', 'examples', 'sample-build', 'app_build_1000.vdf');

function makeBuild({ appExtra = '', depotExtra = '', files = { 'Game.exe': 'exe' }, localPath = '*', recursive = '1', depotId = '1001', innerDepotId = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steam-depot-ready-'));
  fs.mkdirSync(path.join(dir, 'content'), { recursive: true });
  for (const [name, body] of Object.entries(files)) {
    const full = path.join(dir, 'content', name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
  }
  fs.writeFileSync(path.join(dir, `depot_build_${depotId}.vdf`), `"DepotBuildConfig"
{
	"DepotID" "${innerDepotId ?? depotId}"
	"FileMapping"
	{
		"LocalPath" "${localPath}"
		"DepotPath" "."
		"Recursive" "${recursive}"
	}
${depotExtra}
}
`);
  const appPath = path.join(dir, 'app_build_1000.vdf');
  fs.writeFileSync(appPath, `"AppBuild"
{
	"AppID" "1000"
	"Desc" "test build"
	"ContentRoot" "content"
	"BuildOutput" "output"
	"Preview" "1"
${appExtra}
	"Depots"
	{
		"${depotId}" "depot_build_${depotId}.vdf"
	}
}
`);
  return { dir, appPath };
}

const codes = (result) => result.findings.map((f) => f.code);

test('parser handles comments, nesting, unquoted tokens and duplicate keys', () => {
  const nodes = parseVdf(`
// a comment
"Root"
{
	"Name" "a \\"quoted\\" value"
	Unquoted value
	"FileExclusion" "*.pdb"
	"FileExclusion" "*.log"
	"Child" { "Leaf" "1" }
}
`);
  const root = nodes[0];
  assert.equal(root.key, 'Root');
  const byKey = (k) => root.children.filter((c) => c.key === k);
  assert.equal(byKey('Name')[0].value, 'a "quoted" value');
  assert.equal(byKey('Unquoted')[0].value, 'value');
  assert.equal(byKey('FileExclusion').length, 2);
  assert.equal(byKey('Child')[0].children[0].value, '1');
});

test('parser rejects a missing closing brace with a line number', () => {
  assert.throws(() => parseVdf('"Root"\n{\n\t"A" "1"\n'), /Missing closing brace \(line 2\)/);
});

test('bundled example audits clean and excludes the .pdb', () => {
  const result = auditSteamBuild(EXAMPLE);
  assert.equal(result.appId, 1000);
  assert.equal(result.summary.errors, 0);
  assert.equal(result.summary.warnings, 0);
  assert.equal(result.score, 100);
  assert.deepEqual(result.depots[0].files.map((f) => f.path), ['Data/level1.pak', 'Game.exe']);
});

test('SetLive "default" is an error', () => {
  const { appPath } = makeBuild({ appExtra: '\t"SetLive" "default"' });
  const result = auditSteamBuild(appPath);
  assert.ok(codes(result).includes('setlive-default'));
  assert.equal(result.summary.errors, 1);
});

test('shipping steam_appid.txt is an error', () => {
  const { appPath } = makeBuild({ files: { 'Game.exe': 'x', 'steam_appid.txt': '1000' } });
  const result = auditSteamBuild(appPath);
  assert.ok(codes(result).includes('ships-steam-appid'));
});

test('a FileMapping that matches nothing is an error', () => {
  const { appPath } = makeBuild({ localPath: 'Missing/*' });
  const result = auditSteamBuild(appPath);
  assert.ok(codes(result).includes('mapping-matches-nothing'));
});

test('depot ID mismatch between scripts is an error', () => {
  const { appPath } = makeBuild({ innerDepotId: '9999' });
  const result = auditSteamBuild(appPath);
  assert.ok(codes(result).includes('depot-id-mismatch'));
});

test('FileExclusion removes matching files from the depot', () => {
  const { appPath } = makeBuild({
    files: { 'Game.exe': 'x', 'Game.pdb': 'y', 'notes.log': 'z' },
    depotExtra: '\t"FileExclusion" "*.pdb"\n\t"FileExclusion" "*.log"',
  });
  const result = auditSteamBuild(appPath);
  assert.deepEqual(result.depots[0].files.map((f) => f.path), ['Game.exe']);
  assert.equal(result.summary.warnings, 0);
});

test('unexcluded debug symbols warn but do not error', () => {
  const { appPath } = makeBuild({ files: { 'Game.exe': 'x', 'Game.pdb': 'y' } });
  const result = auditSteamBuild(appPath);
  assert.ok(codes(result).includes('ships-debug-symbols'));
  assert.equal(result.summary.errors, 0);
  assert.equal(result.score, 95);
});

test('missing depot script is an error, not a crash', () => {
  const { dir, appPath } = makeBuild();
  fs.rmSync(path.join(dir, 'depot_build_1001.vdf'));
  const result = auditSteamBuild(appPath);
  assert.ok(codes(result).includes('depot-script-missing'));
});

test('CLI exits 0 on the example and 1 on an error build', () => {
  const okOut = execFileSync(process.execPath, [CLI, EXAMPLE], { encoding: 'utf8' });
  assert.match(okOut, /Score: 100\/100/);

  const { appPath } = makeBuild({ appExtra: '\t"SetLive" "default"' });
  const bad = spawnSync(process.execPath, [CLI, appPath, '--format', 'json'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  const parsed = JSON.parse(bad.stdout);
  assert.equal(parsed.summary.errors, 1);
});

test('CLI exits 2 on a missing file', () => {
  const run = spawnSync(process.execPath, [CLI, '/no/such/app_build.vdf'], { encoding: 'utf8' });
  assert.equal(run.status, 2);
});

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseVdf, childrenNamed, valueOf, VdfSyntaxError } = require('./vdf');

/**
 * steam-depot-ready: read-only audit of SteamPipe build scripts.
 *
 * It parses an app_build_*.vdf plus every depot_build_*.vdf it references,
 * expands each FileMapping against the real content folder the way
 * SteamPipe documents (ContentRoot relative to the app script, LocalPath
 * relative to ContentRoot, Recursive and FileExclusion applied), and
 * reports what would actually ship — before steamcmd is ever run.
 * Nothing is uploaded, no login is needed, and no file is modified.
 */

const JUNK_RULES = [
  { test: (rel) => path.posix.basename(rel).toLowerCase() === 'steam_appid.txt', level: 'error', code: 'ships-steam-appid',
    message: 'steam_appid.txt must not ship in a depot; it overrides the App ID Steam provides at launch' },
  { test: (rel) => path.posix.basename(rel).toLowerCase() === 'config.vdf', level: 'error', code: 'ships-login-token',
    message: 'config.vdf can contain a cached Steam login token; never ship it' },
  { test: (rel) => /(_DoNotShip|ButDontShipItWithYourGame)/i.test(rel), level: 'error', code: 'ships-do-not-ship',
    message: 'folder name says DoNotShip; move it out of the build content' },
  { test: (rel) => /\.pdb$/i.test(rel), level: 'warning', code: 'ships-debug-symbols',
    message: 'debug symbols (.pdb) usually should not ship to players' },
  { test: (rel) => /\.log$/i.test(rel), level: 'warning', code: 'ships-log',
    message: 'log file would ship to players' },
  { test: (rel) => /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(rel), level: 'warning', code: 'ships-os-junk',
    message: 'operating-system junk file would ship to players' },
  { test: (rel) => /\.(pem|key|pfx)$/i.test(rel), level: 'warning', code: 'ships-key-material',
    message: 'key/certificate material would ship to players; double-check this is intended' },
];

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]');
  return new RegExp(`^${escaped}$`, 'i');
}

function walkFiles(dir, base, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walkFiles(full, rel, out);
    else if (entry.isFile()) out.push({ full, rel });
  }
  return out;
}

/**
 * Expand one FileMapping LocalPath against the content root.
 * Returns [{ full, rel }] where rel is relative to the content root,
 * using forward slashes. This mirrors the documented SteamPipe rules
 * closely enough for a pre-upload audit; it is not a byte-exact clone
 * of steamcmd's matcher (see README "Honest limits").
 */
function expandLocalPath(contentRoot, localPath, recursive) {
  const normalized = localPath.replace(/\\/g, '/');
  const hasWildcard = /[*?]/.test(normalized);
  const results = [];

  if (!hasWildcard) {
    const target = path.resolve(contentRoot, normalized);
    let stat;
    try { stat = fs.statSync(target); } catch { return results; }
    if (stat.isFile()) {
      results.push({ full: target, rel: path.relative(contentRoot, target).split(path.sep).join('/') });
    } else if (stat.isDirectory()) {
      const all = walkFiles(target, '', []);
      for (const f of all) {
        if (!recursive && f.rel.includes('/')) continue;
        results.push({ full: f.full, rel: path.relative(contentRoot, f.full).split(path.sep).join('/') });
      }
    }
    return results;
  }

  // Wildcard: everything before the first wildcard segment is a directory.
  const segments = normalized.split('/');
  const wildIndex = segments.findIndex((s) => /[*?]/.test(s));
  const dirPart = segments.slice(0, wildIndex).join('/');
  const pattern = segments.slice(wildIndex).join('/');
  const baseDir = path.resolve(contentRoot, dirPart || '.');
  const patternRe = globToRegExp(pattern);
  const basenameRe = globToRegExp(pattern.split('/').pop());

  const all = walkFiles(baseDir, '', []);
  for (const f of all) {
    const relToBase = f.rel;
    const matches = recursive
      ? patternRe.test(relToBase) || basenameRe.test(path.posix.basename(relToBase))
      : patternRe.test(relToBase);
    if (matches) {
      results.push({ full: f.full, rel: path.relative(contentRoot, f.full).split(path.sep).join('/') });
    }
  }
  return results;
}

function isExcluded(rel, exclusions) {
  return exclusions.some((pattern) => {
    const normalized = pattern.replace(/\\/g, '/');
    const re = globToRegExp(normalized);
    const baseRe = globToRegExp(normalized.split('/').pop());
    return re.test(rel) || baseRe.test(path.posix.basename(rel));
  });
}

function auditSteamBuild(appBuildPath) {
  const findings = [];
  const add = (level, code, message, file) => findings.push({ level, code, message, file: file || null });
  const result = {
    appBuildPath: path.resolve(appBuildPath),
    appId: null,
    description: null,
    setLive: null,
    preview: false,
    depots: [],
    findings,
    score: 100,
  };

  let appText;
  try {
    appText = fs.readFileSync(result.appBuildPath, 'utf8');
  } catch (err) {
    add('error', 'app-script-unreadable', `Cannot read app build script: ${err.message}`);
    return finish(result);
  }

  let appRoot;
  try {
    const nodes = parseVdf(appText);
    appRoot = nodes.find((n) => n.key.toLowerCase() === 'appbuild');
    if (!appRoot) {
      add('error', 'not-app-build', 'No "AppBuild" root block found; is this an app_build script?');
      return finish(result);
    }
  } catch (err) {
    if (err instanceof VdfSyntaxError) add('error', 'vdf-syntax', `App script: ${err.message}`);
    else throw err;
    return finish(result);
  }

  const scriptDir = path.dirname(result.appBuildPath);
  const appIdRaw = valueOf(appRoot, 'AppID');
  if (appIdRaw === undefined || !/^\d+$/.test(appIdRaw.trim()) || Number(appIdRaw) === 0) {
    add('error', 'bad-appid', `AppID is missing or not a positive number (got ${JSON.stringify(appIdRaw ?? null)})`);
  } else {
    result.appId = Number(appIdRaw);
  }

  result.description = valueOf(appRoot, 'Desc') ?? null;
  if (!result.description) {
    add('warning', 'no-desc', 'No "Desc" build description; future you will not know what this build was');
  }

  const contentRootRaw = valueOf(appRoot, 'ContentRoot');
  let contentRoot = scriptDir;
  if (contentRootRaw === undefined) {
    add('warning', 'no-content-root', 'No ContentRoot set; LocalPath entries resolve relative to the script folder, which is rarely intended');
  } else {
    contentRoot = path.resolve(scriptDir, contentRootRaw.replace(/\\/g, '/'));
    if (!fs.existsSync(contentRoot)) {
      add('error', 'content-root-missing', `ContentRoot does not exist: ${contentRootRaw} (resolved to ${contentRoot})`);
    }
  }
  result.contentRoot = contentRoot;

  if (valueOf(appRoot, 'BuildOutput') === undefined) {
    add('warning', 'no-build-output', 'No BuildOutput set; steamcmd will write its cache and logs next to the script');
  }

  result.preview = /^(1|true)$/i.test(valueOf(appRoot, 'Preview') ?? '');
  if (!result.preview) {
    add('info', 'preview-off', 'Preview is off: a real run will upload. Consider Preview "1" for the first run of a new script');
  }

  result.setLive = valueOf(appRoot, 'SetLive') ?? null;
  if (result.setLive && result.setLive.toLowerCase() === 'default') {
    add('error', 'setlive-default', 'SetLive cannot be "default"; upload to a beta branch, then set the build live in the Steamworks panel');
  }

  const depotsNode = childrenNamed(appRoot, 'Depots')[0];
  const depotEntries = depotsNode && depotsNode.children
    ? depotsNode.children.filter((c) => c.value !== null)
    : [];
  if (depotEntries.length === 0) {
    add('error', 'no-depots', 'No depots listed; the build would upload nothing');
    return finish(result);
  }

  const seenDepotIds = new Set();
  const depotFileSets = [];

  for (const entry of depotEntries) {
    const depotId = entry.key;
    const depotScriptName = entry.value;
    const depot = { id: depotId, script: depotScriptName, files: [], bytes: 0 };
    result.depots.push(depot);

    if (!/^\d+$/.test(depotId)) {
      add('error', 'bad-depot-id', `Depot ID "${depotId}" is not numeric`);
      continue;
    }
    if (seenDepotIds.has(depotId)) {
      add('error', 'duplicate-depot', `Depot ${depotId} is listed more than once`);
      continue;
    }
    seenDepotIds.add(depotId);

    const depotScriptPath = path.resolve(scriptDir, depotScriptName.replace(/\\/g, '/'));
    if (!fs.existsSync(depotScriptPath)) {
      add('error', 'depot-script-missing', `Depot ${depotId} script not found: ${depotScriptName}`, depotScriptName);
      continue;
    }
    const nameMatch = /depot_build_(\d+)\.vdf$/i.exec(path.basename(depotScriptPath));
    if (nameMatch && nameMatch[1] !== depotId) {
      add('warning', 'depot-filename-mismatch',
        `Depot ${depotId} uses ${path.basename(depotScriptPath)}; the filename suggests depot ${nameMatch[1]} — a classic copy-paste mix-up`,
        depotScriptName);
    }

    let depotRoot;
    try {
      const nodes = parseVdf(fs.readFileSync(depotScriptPath, 'utf8'));
      depotRoot = nodes.find((n) => n.key.toLowerCase() === 'depotbuildconfig');
      if (!depotRoot) {
        add('error', 'not-depot-build', `${depotScriptName} has no "DepotBuildConfig" root block`, depotScriptName);
        continue;
      }
    } catch (err) {
      if (err instanceof VdfSyntaxError) {
        add('error', 'vdf-syntax', `${depotScriptName}: ${err.message}`, depotScriptName);
        continue;
      }
      throw err;
    }

    const innerId = valueOf(depotRoot, 'DepotID');
    if (innerId === undefined) {
      add('error', 'depot-id-missing', `${depotScriptName} does not set DepotID`, depotScriptName);
    } else if (innerId.trim() !== depotId) {
      add('error', 'depot-id-mismatch',
        `${depotScriptName} sets DepotID ${innerId} but the app script lists it as depot ${depotId}`,
        depotScriptName);
    }

    const exclusions = childrenNamed(depotRoot, 'FileExclusion')
      .filter((c) => c.value !== null)
      .map((c) => c.value);

    const mappings = childrenNamed(depotRoot, 'FileMapping').filter((c) => c.children);
    if (mappings.length === 0) {
      add('error', 'no-file-mapping', `Depot ${depotId} has no FileMapping; it would upload nothing`, depotScriptName);
      continue;
    }

    const destinations = new Map();
    for (const mapping of mappings) {
      const localPath = valueOf(mapping, 'LocalPath');
      const depotPath = (valueOf(mapping, 'DepotPath') ?? '.').replace(/\\/g, '/');
      const recursive = /^(1|true)$/i.test(valueOf(mapping, 'Recursive') ?? '');
      if (localPath === undefined) {
        add('error', 'mapping-no-localpath', `Depot ${depotId} has a FileMapping with no LocalPath`, depotScriptName);
        continue;
      }
      const rawNode = childrenNamed(mapping, 'LocalPath')[0];
      if (rawNode && rawNode.raw.includes('\\\\')) {
        add('warning', 'doubled-backslash',
          `Depot ${depotId} LocalPath "${localPath}" contains doubled backslashes; SteamPipe paths use single backslashes`,
          depotScriptName);
      }
      if (/^([a-zA-Z]:[\\/]|\/)/.test(localPath)) {
        add('warning', 'absolute-localpath',
          `Depot ${depotId} LocalPath "${localPath}" is absolute; it will break on any other machine or CI runner`,
          depotScriptName);
      }

      const expanded = expandLocalPath(contentRoot, localPath, recursive)
        .filter((f) => !isExcluded(f.rel, exclusions));
      if (expanded.length === 0) {
        add('error', 'mapping-matches-nothing',
          `Depot ${depotId} LocalPath "${localPath}" matches no files under the content root (after exclusions)`,
          depotScriptName);
        continue;
      }
      for (const file of expanded) {
        const dest = depotPath === '.' || depotPath === ''
          ? file.rel
          : `${depotPath.replace(/\/$/, '')}/${path.posix.basename(file.rel)}`;
        if (destinations.has(dest)) {
          add('error', 'duplicate-destination',
            `Depot ${depotId} maps two files to the same depot path "${dest}"`,
            depotScriptName);
          continue;
        }
        destinations.set(dest, file);
        let size = 0;
        try { size = fs.statSync(file.full).size; } catch { /* already counted as present */ }
        depot.files.push({ path: dest, source: file.rel, bytes: size });
        depot.bytes += size;
      }
    }

    depot.files.sort((a, b) => a.path.localeCompare(b.path));
    depotFileSets.push({ id: depotId, set: new Set(depot.files.map((f) => f.source)) });

    for (const file of depot.files) {
      for (const rule of JUNK_RULES) {
        if (rule.test(file.path)) {
          add(rule.level, rule.code, `Depot ${depotId}: ${file.path} — ${rule.message}`, depotScriptName);
        }
      }
    }

    const hasExecutable = depot.files.some((f) =>
      /\.(exe|app|sh|bat|command)$/i.test(f.path) || !path.posix.basename(f.path).includes('.'));
    if (depot.files.length > 0 && !hasExecutable) {
      add('info', 'no-obvious-executable',
        `Depot ${depotId} contains no obvious executable; fine for a content-only depot, worth a look otherwise`,
        depotScriptName);
    }
  }

  for (let i = 0; i < depotFileSets.length; i++) {
    for (let j = i + 1; j < depotFileSets.length; j++) {
      const a = depotFileSets[i];
      const b = depotFileSets[j];
      if (a.set.size > 0 && a.set.size === b.set.size && [...a.set].every((f) => b.set.has(f))) {
        add('warning', 'identical-depots',
          `Depots ${a.id} and ${b.id} would upload the exact same files; one of them may be a copy-paste of the other platform's script`);
      }
    }
  }

  return finish(result);
}

function finish(result) {
  const errors = result.findings.filter((f) => f.level === 'error').length;
  const warnings = result.findings.filter((f) => f.level === 'warning').length;
  result.summary = {
    errors,
    warnings,
    infos: result.findings.filter((f) => f.level === 'info').length,
    depots: result.depots.length,
    files: result.depots.reduce((sum, d) => sum + d.files.length, 0),
    bytes: result.depots.reduce((sum, d) => sum + d.bytes, 0),
  };
  result.score = Math.max(0, 100 - errors * 15 - warnings * 5);
  return result;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 'B';
  for (const u of units) {
    if (value < 1024) break;
    value /= 1024;
    unit = u;
  }
  return `${value.toFixed(1)} ${unit}`;
}

module.exports = { auditSteamBuild, parseVdf, expandLocalPath, formatBytes };

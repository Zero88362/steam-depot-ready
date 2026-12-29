# steam-depot-ready

[![CI](https://github.com/Zero88362/steam-depot-ready/actions/workflows/ci.yml/badge.svg)](https://github.com/Zero88362/steam-depot-ready/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](https://nodejs.org/)

**Audit your SteamPipe build scripts before steamcmd uploads the wrong thing.**

SteamPipe mistakes are quiet: a `FileMapping` that matches nothing, a depot
script copied from the other platform, `steam_appid.txt` or debug symbols
riding along to players, `SetLive "default"` failing at the end of an upload.
`steam-depot-ready` is a standalone, zero-dependency Node.js CLI that parses
your `app_build_*.vdf` and every `depot_build_*.vdf` it references, expands
each `FileMapping` against your real content folder, and reports exactly what
would ship — per depot, with file counts and sizes. It never uploads, never
logs in, and never modifies a file.

## Quick start

Node.js 20 or newer is required.

```bash
git clone https://github.com/Zero88362/steam-depot-ready.git
node steam-depot-ready/src/cli.js ./steam/scripts/app_build_1000.vdf
```

Try it on the bundled example (AppID 1000 / DepotID 1001 are placeholders):

```bash
node src/cli.js examples/sample-build/app_build_1000.vdf
```

## Usage

```bash
steam-depot-ready <app_build_*.vdf> [options]
```

| Option | Description |
| --- | --- |
| `--format terminal\|json\|markdown` | Output format (default `terminal`) |
| `--output <file>` | Write to a file instead of stdout |
| `--strict` | Exit 1 on warnings as well as errors |
| `--min-score <n>` | Exit 1 if the score is below `n` (0–100) |
| `--help`, `--version` | Help / version |

Exit codes: `0` clean, `1` findings failed the gate, `2` usage or input error —
so it drops straight into CI as a pre-upload check:

```bash
steam-depot-ready steam/scripts/app_build_1000.vdf --strict --format markdown --output depot-audit.md
```

## Example output

```
Steam depot audit: examples/sample-build/app_build_1000.vdf
AppID: 1000  Desc: Example build 0.1.0  SetLive: beta  Preview: on

Depot 1001 [depot_build_1001.vdf]: 2 files, 51 B
  Data/level1.pak (23 B)
  Game.exe (28 B)

No findings. This build script looks ready to upload.

Score: 100/100 — 0 errors, 0 warnings, 0 notes; 2 files, 51 B total
```

## What it checks

- **Script shape**: `AppBuild` / `DepotBuildConfig` roots, VDF syntax with line
  numbers, numeric `AppID` and depot IDs, duplicate depots, missing depot scripts
- **Cross-script consistency**: the `DepotID` inside a depot script vs. the ID
  the app script lists it under, and depot filenames that suggest a different
  depot (the classic copy-paste mix-up)
- **Release traps**: `SetLive "default"` (SteamPipe cannot set the default
  branch live), missing `Desc`, `ContentRoot`, or `BuildOutput`, Preview off
- **FileMapping expansion**: `ContentRoot` resolved relative to the app script,
  `LocalPath` relative to `ContentRoot`, wildcards, `Recursive`, and
  `FileExclusion` applied against the actual files on disk; mappings that match
  nothing and two files landing on the same depot path are errors
- **Things that must not ship**: `steam_appid.txt` and `config.vdf` (cached
  login token) and `*DoNotShip*` folders are errors; `.pdb` debug symbols,
  `.log` files, OS junk (`.DS_Store`, `Thumbs.db`), and key material warn
- **Copy-paste depots**: two depots that would upload the exact same file set
- **Portability**: absolute `LocalPath` entries and doubled backslashes

The score starts at 100, loses 15 per error and 5 per warning.

## Use as a library

```js
const { auditSteamBuild, parseVdf } = require('steam-depot-ready');

const result = auditSteamBuild('steam/scripts/app_build_1000.vdf');
console.log(result.score, result.summary, result.depots);
```

`parseVdf(text)` is also exported: a small KeyValues parser that keeps
duplicate keys in order (build scripts rely on repeated `FileMapping` and
`FileExclusion` entries).

## Honest limits

- This is a pre-upload audit, not a steamcmd replacement. Mapping expansion
  follows SteamPipe's documented rules closely, but it is not a byte-exact
  clone of steamcmd's matcher; when in doubt, also run a `Preview "1"` build.
- A `DepotPath` other than `.` is treated as a destination folder for the
  mapped files by name; deeply nested remapping may be reported approximately.
- It checks the scripts and files you have, not your Steamworks partner
  configuration: depot-to-package assignment, launch options, and branch
  passwords live in the partner site and cannot be verified locally.
- Steam and SteamPipe rules change; the official Steamworks documentation is
  the source of truth.

## Related tools

Part of a small family of zero-dependency pre-flight checks for indie
releases: `steam-page-ready` (store page assets), `itch-page-ready`,
`fab-listing-ready`, `ue-pack-audit`, `ue-asset-manifest`, `devlog-draft`,
and `oss-ready`.

## License

MIT — see [LICENSE](LICENSE). Not affiliated with or endorsed by Valve.
Steam and SteamPipe are trademarks of Valve Corporation.

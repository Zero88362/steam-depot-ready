# Changelog

## 0.1.0 — 2026-12-28

- Initial release.
- KeyValues (VDF) parser with comments, unquoted tokens, duplicate keys,
  and line-numbered syntax errors.
- Audit of `app_build` + referenced `depot_build` scripts: AppID/depot IDs,
  cross-script depot ID and filename mismatches, `SetLive "default"`,
  missing `Desc`/`ContentRoot`/`BuildOutput`, duplicate and identical depots.
- `FileMapping` expansion against the real content folder (wildcards,
  `Recursive`, `FileExclusion`), empty-mapping and duplicate-destination
  detection, per-depot file counts and sizes.
- Shipped-junk rules: `steam_appid.txt`, `config.vdf`, DoNotShip folders
  (errors); `.pdb`, `.log`, OS junk, key material (warnings).
- Terminal, JSON, and Markdown output; `--strict` and `--min-score` CI
  gates; exit codes 0/1/2. Bundled example build.

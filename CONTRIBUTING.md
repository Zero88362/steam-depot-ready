# Contributing

Thanks for helping improve steam-depot-ready.

- Node.js 20+; there are no dependencies to install.
- Run the tests with `npm test` (the built-in `node --test` runner).
- New checks need a test with a minimal build-script fixture, and the finding
  needs a stable kebab-case code.
- Keep the tool read-only: it must never upload, log in, or modify the
  scripts or content it audits.
- SteamPipe behaviour claims should cite the official Steamworks
  documentation in the pull request description.

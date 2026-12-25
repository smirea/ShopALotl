# Continuous integration

`workflows/ci.yml` runs on pull requests, default-branch pushes, and manual dispatches. Every check is its own job and the jobs run in parallel, so a run takes as long as its slowest check. A newer push to a pull request cancels its run in progress; master pushes run to the end so the deploy is never cancelled. All CI helpers run with Bun, pinned by `.bun-version`.

Actions are pinned to commit SHAs. Dependabot checks for action updates weekly.

Bun jobs run the root `lint:ci`, `typecheck`, `test`, `build`, and `schema:check` scripts, one job each, with a 5-minute timeout. `lint:ci` checks oxlint without writing. `schema:check` fails when the generated Swift schema is stale. `.bun-version` and `packageManager` pin Bun; update them together. Commit `bun.lock` after changing dependencies. CI caches package downloads, then always installs with `--frozen-lockfile`.

The pre-commit hook (`lefthook.yml`) already ran the linter, the type check, the schema check, the server tests and `swift test` before the commit existed. CI repeats them for what a hook can't see: a merge, a machine without the hook, and the builds. A CI failure the hook could have caught is a hook bug, so fix the hook. A new check is a package script first. Add it to the hook if it finishes in seconds, and to the `task` matrix as its own job.

The app never runs env-manager in CI. The committed readers (`env.ts`) validate the environment. Bun loads the tracked `.env` defaults for scripts run from the repository root. Keep defaults harmless and complete enough for CI. Never commit `.env.local` or native local secrets, and never cache environment outputs.

No CI check needs a Mac. The pre-commit hook runs `swift test`, which compiles the app's sources for macOS and runs the logic tests, and the TestFlight workflow, the only job on an `xcode-27` runner, compiles the iOS app after a merge to `master`. Build the app before you push a change to it.

<!-- Recorded by claude-code/claude-opus-5-6 (unknown) at the user's request, for tests and checks in CI. The Mac jobs repeated the hook's tests and the TestFlight compile, and pull requests waited on GitHub's Mac runners. -->

The Worker deploys from a master push once every check passed. `workflows/testflight.yml` uploads a TestFlight build on master pushes that touch the app.

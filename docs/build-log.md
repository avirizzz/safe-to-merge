# Build log

How this project was built, one entry per Tirion session. Facts only: no keys, no personal data.
Add an entry (or extend the open one) in every session that changes the repo.

## What was built with what

- **Tirion** wrote the crew's code: everything under `src/` and `test/`, the lint and TypeScript
  config, the GitHub Actions workflow, and the docs in this folder.
- **Claude, outside Tirion**, helped with research, the plan (`SPEC.md`), the setup files, the git
  hooks in `.githooks/`, planting the bugs in `payzorray-target`, and code review.

## Session 1: setup and milestone 1 (Arsonist)

- **Session ID:** `sess_9f83f60e37e2827c`
- **Date and time:** 2026-12-23, from about 12:30 (+0530)
- **Model:** `claude-sonnet-5-5` (Claude, in an interactive Tirion session; no OpenRouter)
- **Asked:** commit the waiting setup files to `main`; branch `feat/arsonist`; plan and build
  milestone 1 only (fake Razorpay server, event log, Arsonist that detects the refused-refund bug);
  then harden the event log; then add this build log. Stop with `npm run check` green and the pull
  request open.
- **Built:** strict TypeScript, ESLint and `node:test` with `npm run check`; the GitHub Actions
  check; the event log (`src/workflow/event-log.ts`); the fake Razorpay server
  (`src/drills/fake-razorpay.ts`); a drill runner that runs target calls in a child process
  against the fake server without editing the target; the checks and the Arsonist
  (`src/drills/checks.ts`, `src/agents/arsonist.ts`); the saved run under `runs/2026-12-23/`.
- **Result:** the Arsonist reports the refund bug under the error, dead, garbage and lost_reply
  conditions, and a call that hangs past 5 seconds. Pull request #1 is open.

### Commits

Made before the `Built-with: Tirion` rule, so they have no trailer and are not rewritten:

| Commit | Message |
|---|---|
| `7f732b5` | chore: add contributor rules, secret-scan hooks, spec update (on `main`) |
| `e92e07d` | docs: plan milestone 1 |
| `daeff4c` | chore: add strict typescript, lint and check |
| `304e5d8` | ci: run npm run check on pull requests |
| `3eb0580` | feat: add event log |
| `11e4722` | feat: add fake razorpay server |
| `fac11c2` | feat: run target calls against the fake server |
| `d64ef9b` | feat: detect refused refunds |
| `18d5faa` | fix: keep dates in evidence paths when scrubbing |

With the trailer:

| Commit | Message |
|---|---|
| `77e7335` | fix: harden event log against partial writes and leaks |
| `dcb6d77` | docs: save arsonist run on the refund bug |
| `c32f938` | docs: add build log and build-with rules |
| `672819c` | fix: validate run dates and harden scrubbing |

The commit that adds this log and later ones carry the trailer too.

### Bugs found and fixed

| Found | How | Fix |
|---|---|---|
| Lint rejected `require()` in the CommonJS drill harness | `npm run check` | Turned `no-require-imports` off for `*.cjs` only (`fac11c2`) |
| The phone scrubber rewrote `runs/2026-12-23/...` to `runs/[phone]/...`, breaking evidence links | Reading the first saved Arsonist run | Phone pattern needs 10+ digits, with a test (`18d5faa`) |
| A kill during a write left a partial last line, and `openEventLog` and `readEvents` crashed | Review by the user | Drop only an unfinished last line and continue the ids; a broken line elsewhere is an error (`77e7335`) |
| `scrub()` broke long ids in URLs, such as `.../actions/runs/20412345678` | Review by the user | URLs are skipped, evidence refs and the `file` field only lose keys and emails (`77e7335`) |
| `gsk_` keys, SonarQube tokens and the `file` field were not scrubbed | Review by the user | Added to the scrubber, with tests (`77e7335`) |
| Refused refund reported as SUCCESS with a made-up id (a real bug in the target, not ours) | The Arsonist | Detected only. The fix is milestone 2 |

Each event-log fix has a test that was run and seen to fail before the fix.

### SonarQube

The quality gate on pull request #1 failed on Security Rating on new code (C, needs A). Issues:

| Rule | Where | Fix |
|---|---|---|
| `tssecurity:S8707` path traversal (5 findings) | `event-log.ts`, `arsonist.ts`; the run date from `process.argv[2]` became part of a path | `runDir()` accepts only `YYYY-MM-DD`; every run path uses it. Tests for `../evil` and similar |
| `typescript:S8786` super-linear regex | `EMAIL` in `event-log.ts` | Bounded lengths; test that a long input stays fast |
| `githubactions:S6505` install scripts | `.github/workflows/check.yml` | `npm ci --ignore-scripts` |

The fix commit is `672819c` (`fix: validate run dates and harden scrubbing`). On that head the
quality gate passed (all conditions OK, 0 open issues) and the `check` job passed.

### Notes

- Pushes to `main` waited for the user's approval; the setup commit reached `main` after it.
- The drill tests that run the real target skip themselves where `../payzorray-target` is missing,
  as on GitHub Actions. See `docs/decisions.md`.

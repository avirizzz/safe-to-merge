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
| A kill during a write left a partial last line, and `openEventLog` and `readEvents` crashed | Claude's code review | Drop only an unfinished last line and continue the ids; a broken line elsewhere is an error (`77e7335`) |
| `scrub()` broke long ids in URLs, such as `.../actions/runs/20412345678` | Claude's code review | URLs are skipped, evidence refs and the `file` field only lose keys and emails (`77e7335`) |
| `gsk_` keys, SonarQube tokens and the `file` field were not scrubbed | Claude's code review | Added to the scrubber, with tests (`77e7335`) |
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

## Session 2: milestone 2 (the refund bug end to end)

- **Session ID:** `sess_9f83f60e37e2827c` (the same Tirion session as above, continued after pull
  request #1 was merged)
- **Date and time:** 2026-12-23, from about 13:00 (+0530)
- **Model:** `claude-sonnet-5-5` (Claude, interactive Tirion). The night model on OpenRouter is used
  only for the one trial call and the one real run, and their tokens and cost are logged below.
- **Asked:** tag `v0.1.0`; branch for milestone 2; install `@future-agi/omega-core`; run the
  Arsonist, Medic and Fire Marshal as Omega workflow steps with saved progress; test the night
  profile with one tiny headless call; fix the refund bug on a branch of `payzorray-target`; and,
  as small commits, the README, one finding per bug, CI that checks out the target, the
  SonarQube issue queue in the spec, and this log.
- **Built so far:** `v0.1.0` tagged on the merge commit `60fb866`; `@future-agi/omega-core` 1.9.0
  installed with `--ignore-scripts`; one finding per bug that lists its conditions, with
  `lost_reply` worded as "the refund was issued but the app saved a made-up refund id"; CI that
  checks out `avirizzz/payzorray-target` beside this repo so the drill tests run.
- **Commits (branch `feat/medic-job`, all with the trailer):** `9b5bddf` chore: add omega-core
  1.9.0; `5b8885a` docs: say what works in the readme; `87e30e3` feat: one finding per bug with
  its conditions; `7aed677` ci: check out payzorray-target so drill tests run; `ccf0e33` docs: add
  sonarqube issue queue to the spec.
- **Built since:** `docs/plan-milestone-2.md`; named run folders and a `phase` for drills before
  and after a fix; the Tirion runner (night settings check, headless call, tokens and cost); the
  Medic (failing test first, then the fix, two tries each, then "needs a human"); the Fire Marshal
  (commit order, diff rules, full tests, repeated drills, SonarQube gate on the exact commit); the
  GitHub and SonarQube publisher (branches only, merge pinned to the checked commit); the refund
  job as an Omega workflow (`npm run job -- <run name>`) with `FileWorkflowRunStore` and
  `createWorkflowCheckpointer`. Tests use a fake model. A kill test of the Omega checkpointer showed
  that steps a and b did not run again after a restart at step c.
- **Night profile test:** one headless call with `openrouter-night` and
  `deepseek/deepseek-v4.1-flash-1214` returned "OK": 12,712 input and 18 output tokens, $0.001784.
- **Commits (more):** `915a8a8` docs: plan milestone 2; `6aad64f` feat: named run folders and drill
  phases; `47c23d3` feat: add tirion runner with night profile checks; `6dc4499` feat: add medic
  that writes the failing test first; `e444289` feat: add fire marshal that proves the fix;
  `7147780` feat: add github publisher and sonar gate waiter; `0059c7f` feat: run the refund job as
  an omega workflow; `8645a74` ci: pin the target to the commit with the refund bug.
- **Bugs and issues found:** the Omega workflow needs a writable home for its key file, so the job
  sets `OMEGA_HOME` to the ignored `state/` folder. My own diff-rule test caught a timeout pattern
  that missed `setTimeout(fn, 5000)`. The end-to-end test showed the Fire Marshal wrongly counted
  the symlinked `node_modules` as an uncommitted change. Both were fixed. The first night-profile call failed because Tirion had no profile
  named `openrouter-night`; it was set up by the user, and the call cost nothing. The corrections
  above ("Review by the user" became "Claude's code review") were made in this session.
- **SonarQube:** pull request #2 failed the gate once on Security Rating (`typescript:S4036`, the
  `PATH` lookups for `git`, `gh` and `tirion`, plus an object default in a test helper). Fixed in
  `0ca0046` by resolving the tools from fixed folders, with a test that failed first. The gate then
  passed with 0 open issues and the pull request was merged as `e0dbe9e`.

### First real run with the night model (`runs/2026-12-23-trial1`)

- The Arsonist found three bugs: `invented_refund` under error, dead and garbage; the refund
  issued but saved with a made-up id under lost_reply; and the 5 second limit under hang.
- The Medic ended `needs_human` on both tries at the failing-test phase. Tirion wrote a test that
  failed on the bug, as asked, but its own completion check then failed, so it exited 1 as
  `incomplete` (`recovery_exhausted`), and the Medic read that as "did not finish".
- Tokens and cost: 317,498 input and 4,071 output tokens, $0.006240. No pull request was opened on
  the target and nothing was merged.
- Fix (`2a77545`): a run that ends `incomplete` with `recovery_exhausted` and exit 1 is now judged by
  code. A timeout (143), a lost connection (75), a refusal or a failed start still count as unusable.
  Tests: the parser cases and the Medic accepting such a run, and rejecting one that changed
  nothing. The run's files were committed as `1d066b7`.

### Second real run with the night model (`runs/2026-12-23-trial2`)

- Run on the branch with the Medic fix. The Medic wrote the failing test, then the fix. The Fire
  Marshal passed it: 68 tests, 0 failing, drills clean under error, dead, garbage and lost_reply, and
  the SonarQube quality gate passed on the exact commit `fd4e5d4`.
- The pull request on the target (`avirizzz/payzorray-target#1`, "fix: report refused refunds") was
  merged after the gate. Nothing was pushed to `main` directly.
- Tokens and cost: 225,510 input and 3,941 output tokens, $0.005252.
- The `hang` finding (5 second limit) is a separate bug and was not part of this job.
- The run folder was scanned for keys, emails, home paths and `.env` values; the only match was the
  non-secret Sonar project key.
- Pull request #3 (`239a3d0`, the Medic fix and both real runs) passed its checks and the SonarQube
  gate and was merged. Tag `v0.2.0` was added on that merge.

## Session 3: the night shift (Part A and Part B)

- **Session ID:** `sess_9f83f60e37e2827c` (same Tirion session, continued)
- **Date and time:** 2026-12-23, from about 15:00 (+0530)
- **Model:** `claude-sonnet-5-5` (Claude, interactive Tirion). No night-model run in this session.
- **Asked:** finish the crew for the 6-hour shift: `npm run night` with a saved deadline; three
  queues (refund bug, SonarQube issues, library updates); `requireTest:false` jobs; code-only update
  checks; heartbeat, budget stop, failure rules; `npm run plug-test`; the report; the Guard; the README.
- **Built, Part A (PR #4, merged as `eb9bcf5`, tag `v0.3.0`):** one-commit fix jobs for the Medic
  and Fire Marshal; `runFixJob(spec)` replacing the refund-only workflow; the SonarQube issue queue
  (security first, public API); update checks in a clone with its own `node_modules`; the night loop
  (`shift.json`, deadline kept on resume, heartbeat, budget, three-failure rule, two attempts); and
  the plug test, which kills the run inside the second fix job and checks that no finished step ran twice.
- **Built, Part B:** the Guard (`guard.log` every 30 seconds, log only), `report.html` rebuilt from
  saved results after every job, and the README.
- **Commits (Part A, with the trailer):** `feat: allow one-commit fixes without a failing test`,
  `feat: run any fix job as a workflow, add sonar queue`, `feat: check library updates with code
  only`, `feat: add night shift loop with saved deadline`, `feat: add npm run night and the plug
  test`, `docs: record night shift decisions`. Part B: `feat: add guard that logs disk, memory and
  battery`, `feat: rebuild report.html after every job`, and the README and log commit.
- **Bugs found and fixed:** my first budget test also charged update checks, and my first resume
  test never stopped the first run, so both were rewritten (the resume test now cuts the process
  off after the second job). A test counter of two digits broke a run name and was padded.
- **SonarQube:** PR #5 passed CI and SonarCloud Code Analysis, and merged as `76c173b`.
  Remote tag `v0.5.0` points to that merge.
- **Not run:** no real night job and no long queue.

## Session 4: dashboard and demo

- **Session ID:** `sess_9f83f60e37e2827c` (continued).
- **Date and time:** 2026-12-23, about 09:04 UTC.
- **Model:** `gpt-6.2-sol` in Tirion, with user approval for the demo work. No OpenRouter.
- **Asked:** finish what was needed before a demo.
- **Built:** a read-only dashboard with live polling and a saved-run view; links to before/after
  drills, the exact checked commit, gate and PR; and a no-keys demo walkthrough in the README.
  The timeout remains a separate finding. Trial 2 had no Guard data or deadline.
- **Commits:** `c7d69a1` (recording model), `03e5f0b` (read-only server and Guard load),
  `4c17640` (dashboard page and command), and this docs update. No new target bugs found;
  the dashboard shows the saved findings rather than rerunning the job.
- **Checked:** `npm run check` passed 129 tests. `npm run plug-test` resumed with all 12
  finished steps run once. Opened Trial 2 at two browser widths and expanded the Fire Marshal
  timeline. No real shift was started.
- **SonarQube:** PR #6 flagged the artifact route (`tssecurity:S2083`). The handler now uses the
  URL only to match a logged link against actual file entries under the run’s evidence directory.

## Session 5: morning brief and run chat

- **Session ID:** `sess_9f83f60e37e2827c` (continued).
- **Date and time:** 2026-12-23, about 09:48 UTC.
- **Model:** `gpt-6.2-sol` in Tirion. OpenRouter is used only for optional dashboard Q&A here.
- **Asked:** make the trial easy to read, surface the morning brief, and add follow-up chat.
- **Built:** `b12bb84` added the brief, short finding descriptions and a chronological log.
  `462b2ce` added opt-in OpenRouter chat and same-origin guards. The first live summary omitted
  citations, so the follow-up asks for structured event IDs and discards IDs outside the evidence.
  No night shift was run or target code changed.
- **Checked:** 133 tests passed. The brief fit the desktop and phone layouts. The updated
  OpenRouter summary returned links to 10 entries from the saved trial.

## Session 5 continued: shift console

- **Session ID:** `sess_9f83f60e37e2827c` (continued).
- **Date and time:** 2026-12-23, about 10:17 UTC.
- **Model:** `gpt-6.2-sol` in Tirion. No night shift was started.
- **Asked:** technical summaries, full logs on demand, persistent sidebar chat, and a live console.
- **Built:** `3053a77` redesigned the brief, log, and chat. The shift console adds a timer from the
  saved deadline, current job and crew status, Guard telemetry, and links to logged source and diffs.
- **Checked:** the dashboard tests cover active, quiet, and ended states. A local browser check
  verified the ticking clock, phone layout, chat citation jump, and full log disclosure.
- **SonarCloud:** PR #8 flagged implicit string sorting (`typescript:S2871`). The console now
  compares parsed timestamps to find the last activity.

## Session 6: Omega agents and the SonarQube gate retry

- **Session ID:** `sess_9f83f60e37e2827c` (continued).
- **Date and time:** 2026-12-23, about 10:41 UTC.
- **Model:** `claude-sonnet-5-5` in Tirion. OpenRouter is used only by the Omega agents during a trial or
  shift. No night shift was started.
- **Asked:** two real Omega model agents, and one more attempt on a new branch when the SonarQube gate fails.
- **Built:** the Investigator reads each finding and numbered source lines before the Medic, names a line, and
  passes notes to Tirion's prompt. The Reporter writes the report summary from saved results only. Both log
  tokens and cost, count against the shift budget, and are skipped if the model fails. A failed gate closes
  the pull request and gives Tirion the failed conditions and open issues on a `-retry` branch. A second failure
  is marked "needs a human". A gate timeout is not retried.
- **Checked:** PR #9 passed CI and the SonarQube gate with 148 tests. Tagged `shift-1` at `6555c6f`. One real
  Omega call with a fixed prompt confirmed `OMEGA_MODEL` answers and its cost is read ($0.000003). The gate retry
  and the Investigator have only run against scripted models, not a real job.

## Session 7: dashboard follows the latest run

- **Session ID:** `sess_9f83f60e37e2827c` (continued).
- **Date and time:** 2026-12-23, after the `shift-1` tag.
- **Model:** `claude-sonnet-5-5` in Tirion. No night shift was started.
- **Asked:** commit and push the dashboard work done since `shift-1`, and get ready for the final run.
- **Built:** `0ecd040`. The dashboard no longer needs `--live` or a run name. `/` is the live run, or the last
  saved run when nothing is running, and `/brief` is the Morning brief for the last finished run. The brief and
  PDF unlock only on a completion record. Chat docks beside the page on wide screens.
- **Checked:** `npm run check` passed 152 tests on a copy beside the CI-pinned target, because the local target
  is past the refund fix that three tests look for. The crew code (`src/agents`, `src/workflow`, `src/report`,
  `src/drills`, lockfiles) is identical to `shift-1`.
- **Known gap:** the live pages have only been checked against fixtures, never a real shift.

## Session 8: final shift and Morning brief

- **Session ID:** `sess_9f83f60e37e2827c` (continued).
- **Date and time:** 2026-12-23, after the shift ended at 23:05 IST.
- **Model:** Claude Sonnet in Tirion.
- **Shift:** `2026-12-23-shift1` ran 17:05 to 23:05 IST: 125 fixes merged, 3 left for a human, 10 library
  checks, $0.20.
- **Asked:** a Morning brief that reads as a brief, important events first, full log on demand, and a crew
  grid with each agent's numbers and an MVP.
- **Built:** PR #11 (the shift runs to its deadline, IST times, shorter comments), then the new brief.
- **Bug found:** the Reporter was given only the last 80 results, so its summary said 69 merged fixes instead
  of 125. Code now counts the totals it is given.
- **Checked:** dashboard and report tests, typecheck and lint, and the page in a browser at desktop and phone
  widths.

## Session 9: behaviour checks, trial 3 and the hosted dashboard

- **Session ID:** `sess_9f83f60e37e2827c` (continued).
- **Date and time:** 2026-12-24, from about 00:20 to 08:22 (+0530).
- **Models:** `claude-sonnet-5-5` and `gpt-6.2-sol` in Tirion.
- **Asked:** compare MergeSafe with other entries and strengthen it for judging; run a 3-hour follow-up trial on
  seeded regressions without telling the crew; publish its logs; host the dashboard with chat for both runs;
  add an MIT license and a README section for judges.
- **Built** (`47d60ec` to `8e0b423`):
  - Behaviour checks that run outside the fix, with one retry when they fail; recovery after a crash before
    the pull request or after a merge request; a read-only check that SonarQube closed a merged issue; Omega
    evals and audit demos (`47d60ec`).
  - The trial 3 archive and Tirion transcripts (`5487f2a`, `189bd07`).
  - The Vercel dashboard bundle and a Groq chat limited to 20 requests per IP per hour on each server
    instance (`189bd07`).
  - The judging section, the MIT license and fixes for SonarQube security findings (`5111e3b` to `8e0b423`).
- **Trial 3** (`2026-12-23-trial3`): Tirion in this session seeded the regressions in the target's shared helpers
  ([target PR #128](https://github.com/avirizzz/payzorray-target/pull/128)). The run ended with 68 jobs
  finished, 56 fixes merged, 3 retries after a failed behaviour check, 2 fixes left for a human and $0.08
  spent. It was not unattended: skipped jobs were added by hand, the crew was restarted and the deadline was
  extended by 10 minutes.
- **Checked:**
  - `47d60ec`: `npm run check` passed 166 tests; the Omega evals and the plug test passed.
  - Pull request #15: the SonarQube gate failed on security findings, then passed after `d5bbcb0`, `c35f20e`
    and `8e0b423`. On the merged result, `npm run check` passed 160 tests, with 0 failures and 9 skipped
    because the target repository was not beside that checkout.
  - Hosted dashboard: the home page and both Morning briefs returned HTTP 200, and chat answered for both runs.

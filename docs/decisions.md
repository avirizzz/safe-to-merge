# Decisions

## Run TypeScript directly with Node, check types with tsc

Chosen: Node 22.18+ strips types itself, so scripts and tests run as `.ts` with no build step.
`tsc --noEmit` does the type check, with `erasableSyntaxOnly`. Rejected: a build to `dist/`
(more moving parts) and `tsx` (an extra dependency).

## Test with `node:test`

Chosen: the built-in runner, no dependency. Rejected: vitest and jest (extra dependencies the
spec does not list).

## Lint with ESLint and typescript-eslint

The spec asks for lint but names no tool. Chosen: `eslint`, `@eslint/js`, `typescript-eslint`,
`typescript` and `@types/node` as dev dependencies only. Rejected: Biome (a different
stack from the one the spec names) and a separate formatter (`.editorconfig` covers basics).

## Run target calls in a child process

Chosen: each drill runs one target call in a child Node process with a preload that redirects the
Razorpay SDK to the fake server. This gives a hard 5 second kill and a clean module state per
condition, and leaves the target untouched. Rejected: loading the target in-process (module
cache and env leak between conditions, and a hung call would hang the Arsonist) and editing the
target to read a base URL (the target must stay as it is).

## Drill tests that need the target skip themselves when it is missing

Chosen: tests that run the real `payzorray-target` skip when `../payzorray-target` is absent, as
it is on GitHub Actions. The checks that decide pass or fail are tested on built results, so CI
still covers them. Rejected: committing a copy of the target or its `node_modules` (too big, and
the target must stay the one source of truth).

## The crew's code changes happen in a clone, not in the target folder

Chosen: the Medic clones `../payzorray-target` into `.worktrees/<job>` (ignored by git) and links its
`node_modules`. Commits and pushes there use `-c core.hooksPath` so the secret scan runs and no
Git config is written. Rejected: a Git worktree of the target (writes inside the target's `.git`)
and editing the target folder directly (the Arsonist reads it, and a failed job would leave it
dirty).

## The Medic opens the pull request, the Fire Marshal can close it

Chosen: the SonarQube gate runs only on a pull request, so the Medic pushes its branch and opens
it, and the Fire Marshal closes it with a comment when it rejects the fix. Rejected: opening it
after the checks (no gate to wait for, and rejected fixes would leave no trace on GitHub).

## The Fire Marshal judges the job's own findings

Chosen: after the fix, the checks that belong to the job must be clean under every condition, and
no other check may fail where it passed before. The 5 second limit finding (`hang`) is a separate
bug and stays for its own job. Rejected: requiring zero findings overall (it would block a correct
fix for an unrelated bug).

## The CI target is pinned

Chosen: CI checks out the target at the commit that still has the refund bug, because the
Arsonist test asserts that the bug is found. Once the fix is merged in the target, `main` no
longer has it. Rejected: following `main` (the test would fail after the first real fix).

## Fix jobs and update checks take turns

Chosen: the night loop alternates one model job and one code-only update check, in queue order
within each kind (current SonarQube issues or library releases). The known refund regression stays
in the stand-alone drill and out of new shift queues. The update checks cost nothing, so
they fill the time between model jobs. No budget pacing: model jobs stop at `SHIFT_BUDGET_USD`, and
after three model failures in a row only code-only work carries on. Rejected: running the whole
SonarQube queue first (the shift would sit at its end with nothing to do) and pacing spend by the clock
(a job costs about $0.005, so the budget is not the limit).

## A SonarQube issue is a one-commit job

Chosen: no failing test. One fix commit that changes one source file and no test; all tests pass; the
quality gate passes on the exact commit. Rejected: asking the model for a test of every code smell
(most have no behaviour to show).

## An update check uses a clone with its own node_modules

Chosen: `npm ci --ignore-scripts` in a clone per library, then `npm install --no-save` of each version
to test. The Medic's clones link the target's node_modules, so an install there would change it.
When the latest release changes tests or drills, a halving search over the releases in between finds
the first one. Only the payment SDK has a drill; every other library says "tests pass, behaviour not
checked", never "safe". Rejected: stepping through every release (hundreds for some libraries).

## Resume is one saved file plus one checkpoint per job

Chosen: `state/<run>/shift.json` holds the deadline, the queue, the budget and each job's result, and
every fix job has its own Omega checkpoint file and thread. A restart with the same command keeps the
deadline and skips finished jobs and finished steps. A killed step runs again, from a clean clone.
`npm run plug-test` proves it. Rejected: one checkpoint for the whole shift (a job that fails would
block the rest).

## The harness is plain CommonJS

The target is CommonJS and the preload must patch `axios` inside the target's `node_modules`, so
the harness is a small `.cjs` file. Crew code outside the harness is TypeScript.

## The dashboard follows logs, not the workflow

Chosen: a separate loopback-only server. Event logs supply the timeline, claims and evidence;
`shift.log` supplies the deadline, restart markers and queue outcomes; `guard.log` supplies machine
readings. A recording never calls the crew or reads private checkpoint files. The server can open
only linked drill and result JSON from the selected run, and leaves absent data unknown. Rejected:
a general file server, sharing the shift process, or inventing replay data to fill blank fields.

The morning brief and technical PDF unlock on the final `shift ends:` entry, written only after
report finalization. Old single-job recordings can use their saved completion summary. The brief
is computed locally; the read-only PDF includes all saved log entries and linked local evidence,
with no browser print step or added runtime dependency. Rejected: treating an elapsed timer,
quiet agents, or recording mode alone as proof the run finished.

Opt-in OpenRouter chat is separate:
no startup request, no tools, no raw artifact files, and no chat written to disk. Answers use
log entry IDs validated against the selected evidence. Rejected: generating the only copy of
the brief with a model or giving chat the crew's permissions.

The live console shows the active job only when there is a logged start. It matches fresh agent
activity to that job attempt and uses the logged deadline across restarts. Source locations link
to a logged commit when available, otherwise to labeled current source. Code changes open logged
commits or pull request diffs. Rejected: reading arbitrary files or uncommitted diffs from the
crew’s worktrees, or using browser-open time as the start of the shift.

The Investigator and the Reporter are Omega agents with no tools, on `OMEGA_MODEL`. They read and write
text only: they cannot edit files, open pull requests or merge. The Investigator's line numbers are kept only
when the source window it was shown contains them. The Reporter reads saved results only, and the report's
counts, verdicts and proof links stay code. Both are optional: a model failure logs "Skipped" and the job or
report carries on, and three Reporter failures in a row leave it alone. Their cost is added to the shift's
spend. Rejected: letting a model decide pass or fail, or merge.

A failed SonarQube gate (status ERROR, not a timeout) gets exactly one more attempt: the Fire Marshal closes the
first pull request, then the Medic tries again on `<branch>-retry` with the failed conditions and the open
issues. The same checks and gate apply, and a second failure is "needs a human". The retry is a workflow step,
so a restart resumes it and cannot open a third pull request. Rejected: retrying a timeout (it says nothing
about the code), and retrying other rejections (they are the Medic's own two tries).

The dashboard has two pages and picks its own run. `/` is the live run: the one running now, otherwise
the one active last, judged by the time stamps in the logs. `/brief` is the Morning brief for the last
finished run, so it stays readable while a newer shift is going. A run is running when it has not recorded
completion and was heard from in the last five minutes. `--run` pins both pages to one run. The brief and
PDF need a completion record. Rejected: separate live and recording modes, which needed the run name typed
in and left the page on an old run while a shift was going; one page holding both the live run and the
brief, which buried the brief under the live console; a state file written by the dashboard, which would
break its read-only rule when the logs already hold the last run's state; and file modification times,
which a checkout changes.

The Morning brief leads with counts, the Reporter's summary, jobs that need a person, gate retries, the biggest
fixes and key moments, with the full log folded below. Counts come from the saved results, not the model. A
corrected summary goes to `brief-summary.json`, beside the shift's own `summary.json`. Rejected: showing the
whole log first, and overwriting the crew's saved summary. The crew grid takes each agent's numbers from the
event log, and the MVP is whoever used the most model tokens, so it is read from the log, not picked.

The short verification demo evaluates the crew's workflow against local fixtures and keeps the six-hour
recording unchanged. Its independent behavior check is opt-in, and the separate Tirion review has no merge
authority. Rejected: another full shift, or treating the model's review or a fixture gate as a real gate.

## Independent behavior verdicts and merge recovery

The archived order-completion regression now has a required contract for its rule and file. Tirion gets
one retry on a failed assertion; unavailable evidence is held. Record merge intent before asking GitHub
and reconcile an interrupted request against the merge commit's second parent, not the current PR ref.
Rejected: rerunning a possibly accepted merge, using a model's verdict, and relabeling old shift results.

The pre-publish Medic checkpoint preserves a tested commit and its usage outside the candidate checkout.
An unchanged branch can resume publication; a dirty, missing or moved checkout is held. Issue closure is
a separate read-only receipt: an exact-head PR gate is not proof the issue closed on analyzed main.

Trial 3 used its own state and report. Its live findings came from SonarQube on target `main`, and
independent checks ran outside the candidate checkout. The log records manually requeued jobs and the
extension. Rejected: counting seeded changes or scripted demo outcomes as verified repair merges.

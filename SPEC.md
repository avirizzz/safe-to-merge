# Safe to Merge: build spec

**Pitch:** Your tests say the update is fine. Our night crew checks whether that's true.

An overnight crew that takes each outdated library in a real app, compares the app's
behaviour on the old and new version (in normal and outage conditions), has Tirion fix
what breaks, proves the fix, and leaves a merge list for the morning.

## Ground rules

- TypeScript, Node 22.18+, `@future-agi/omega-core`. Never install from the `@omega` scope.
- Plan first, then build one milestone at a time. Keep files small and tested.
- Follow `CONTRIBUTING.md` for branches, commits, pull requests and tags. Push after every commit.
- Target app: `../payzorray-target`, a copy of Payzorray. Never touch the original repo.
- Every payment call goes to a local fake Razorpay server. Never use real keys, and never
  call api.razorpay.com. If a real key is present in the environment, refuse to start.
- Pass or fail is always decided by code, never by a model.
- Every target code change is written by Tirion.
- Nothing merges into `payzorray-target` main unless its SonarQube Cloud quality gate passes.
- Never ask a person anything during a shift.

## Two kinds of bugs in the target

`payzorray-target` contains real bugs that were already in the app, and 22 planted on purpose.
The planted ones cover money, access control, input checks, webhooks, leaks and time limits.

- The crew must find them itself. It may only read `safe-to-merge` and `payzorray-target`.
  Put every other folder on the `never` list in `rules.json`.
- Keep the evaluation labels and answer key out of agent inputs and dashboard and morning-report
  copy. Report what the crew actually observed. After the shift, keep the answer key and separate
  counts in `evals/`.

One real bug, to use as the acceptance test for milestone 1: in `refundOneTimePayment`
(`src/services/payments/razorpay.js`), when Razorpay refuses a refund, the app still reports
SUCCESS with a made-up refund id. The right behaviour is to report the failure.

## Bug hunt queue

Runs after the update queue. One Omega workflow per area, so that a kill loses one area at most:
orders, refunds and cancellation, wallet and mandates, saved cards, webhooks, coupons, bundles,
agent tokens, addresses and profile, web search, error handling and logs, access from other sites.

For each area the Arsonist checks these rules in code, using two customers and two merchants:
nobody sees or changes another's data; money in equals the price; money out never exceeds money
in; nothing happens twice; invalid amounts and quantities are refused; unsigned webhooks are
refused; every outside call ends within 5 seconds; no private data in errors or logs.

When every area is done, go round again with new inputs. A pass that finds nothing is reported
as exactly that. Never add idle waiting to make the shift longer.

## The SonarQube issue queue

Runs first, before the update queue. Each open SonarQube Cloud issue on `payzorray-target` is
one job, taken in this order: security vulnerabilities, security hotspots, then reliability, then
maintainability. The same Medic and Fire Marshal steps apply, and the fix is merged only after the
quality gate passes on its exact commit. Build it in milestone 5.

## The update queue

Backend first. All ten are behind, and all 66 tests pass on each update alone:
`@ai-sdk/anthropic`, `@ai-sdk/google`, `@supabase/supabase-js`, `ai`, `csv-parse`,
`dotenv`, `express`, `pdfkit`, `razorpay`, `zod`.

Then, to fill the shift with real work, step through the releases between the installed
and latest version, to find which release changed a behaviour. The three React frontends
have no tests, so leave them until last.

## Crew

One Omega workflow per update.

| Agent | Kind | Job |
|---|---|---|
| Mapper | Omega agent | Find where the app uses the library. Output a list of calls to exercise. |
| Arsonist | Code | Run those calls on the old and new version. Conditions: ok, dead, error, hang, lost_reply, garbage, same request twice at once. Record requests sent, status, output and wait time. |
| Investigator | Omega agent | Explain each difference or failure and name the line responsible. |
| Medic | Omega agent + Tirion | Tirion writes a failing test first, then the fix. Two tries, then "needs a human". |
| Fire Marshal | Code | Repeat the same condition on the fix. Run all tests. Reject skipped, deleted or weakened tests, longer sleeps, and edits outside the job. Wait for the SonarQube gate on that exact commit. |
| Reporter | Omega agent | Write the morning report from the saved results only. |

## Managers

**Guard (code, every 30 seconds).** Log disk, memory, load and battery to `runs/`. On macOS
use `memory_pressure -Q`, not `os.freemem()`. Under 5 GB of disk: clean finished worktrees,
then pause. Low memory: one worker. On battery: save and stop cleanly. Pause means "start no
new jobs"; never freeze a live job.

**Decider (rules first).** Read `rules.json` with `allow` and `never` lists. Agents cannot
edit it. On a Tirion `permission_fail`: if the rules allow the tool, retry once with
`--allow-tool`; otherwise save the question to `parked.json` and take the next job.
Never allow: deleting outside the worktree, reading or writing secrets, pushing to main,
real network payment calls, going over the spending limit. Never use `auto-approve-ask`.

**Shift Lead (Omega agent, every 20 minutes).** Read the log and git diffs. Flag stuck,
looping or out-of-scope jobs. It may stop or requeue a job. It may not approve code.

## Models and spending

| When | What runs | Model |
|---|---|---|
| Building the crew | Interactive Tirion sessions | Claude |
| Trial run and 6-hour shift only | Headless Tirion and the Omega agents | `deepseek/deepseek-v4.1-flash-1214` on OpenRouter |

- Never use OpenRouter to build the crew, and never use the Claude plan in a shift. Tests use a
  fake model and cost nothing.
- Headless Tirion always gets `--build-provider-profile "$TIRION_NIGHT_PROFILE"` and
  `--build-base-model "$TIRION_NIGHT_MODEL"`. Omega uses `OMEGA_MODEL`. Refuse to start if any
  of these or `OPENROUTER_API_KEY` is empty.
- Finding bugs doesn't rely on the model: the Arsonist's checks do that in code. The model
  suggests where to look, explains causes and writes fixes.
- The budget is under 4 US dollars. Keep prompts short, send only the files a job needs, pass
  `--max-model-requests 40`, and log tokens and cost for every job.
- After the trial run, print the average cost per job and how many jobs the budget covers.
- Start no new jobs once `SHIFT_BUDGET_USD` is spent. Checks that need no model carry on.
- On a credit or rate-limit error, save, wait and retry. After three failures, stop model work,
  carry on with checks that need no model, and say so in the report. Never print keys.

## Running Tirion

    tirion --cd <worktree> --mode build --prompt-permission-mode fail-on-ask \
      --timeout 1200 --format result-json --result-file <file> --prompt "<task>"

Exit 0 means completed, 1 incomplete or refused, 75 lost connection, 143 timed out. Start
every attempt from a clean worktree, because a step interrupted by a kill runs again.

## Saving progress

This was tested on omega-core 1.9.0 and resumes without redoing finished steps:

    const checkpointer = createWorkflowCheckpointer({ store: new FileWorkflowRunStore(path) });
    await app.runWorkflow(workflow, input, { threadId: "<fixed id per update>", checkpointer });

Run the same command with the same `threadId` after a kill. Passing only `onCheckpoint`
did not work: finished steps ran again.

Add `npm run plug-test`. It kills the process mid-job, restarts it, and fails if any
finished step ran twice. It must work without API keys.

## Outputs

- `runs/<date>/shift.log`: a timestamp on every line, with a heartbeat each minute.
- `runs/<date>/report.html`: one page, written at the end of the shift, in this order:
  1. The verdict: "N updates checked. A safe to merge. B fixed. C need you."
  2. One row per update: verdict, what changed, proof.
  3. Bugs found in the app, with before and after. Do not guess which were planted.
  4. Fixes that were rejected, and why.
  5. Questions saved for you, with Yes / No / Always.
- "Always" adds an `allow` rule for the next shift. It can never override `never`.

## Event log (build this from milestone 1)

Every agent appends one JSON line per action to `runs/<date>/events.jsonl`. The dashboard and
the morning report read only this file, so anything not logged can't be shown.

    { "id": 412, "at": "2026-12-23T16:02:11.120Z", "agent": "medic", "job": "refunds",
      "state": "started|working|done|failed|parked", "message": "Writing a failing test",
      "file": "src/services/payments/razorpay.js", "line": 241,
      "evidence": [{ "kind": "code|test|commit|pr|sonar|drill", "label": "...", "ref": "..." }] }

- `ref` is a file and line, a saved output file under `runs/`, a commit SHA or a URL.
- Any claim that something is broken, fixed or safe must carry evidence. Without it, the
  dashboard and the report show the claim as "unproven".
- Never log keys, or customer names, emails or phone numbers.

## Dashboard

`npm run dashboard` serves one local page on 127.0.0.1. It is read-only and runs as a separate
process: starting, stopping or crashing it can't affect a shift. It has no buttons that control
the crew. Plain HTML, CSS and JavaScript, no framework. It refreshes every 2 seconds.

1. Top bar: time running, time left, jobs done, bugs proven, fixes merged, rejected, parked, cost.
2. Agents: one card each, with its state, current job, the file and line it is working on, and
   how long it has been on it. No event for 5 minutes shows as "quiet", not as "working".
3. Timeline: the whole shift, one row per agent, with restarts marked.
4. Findings: one row per bug, with before and after, and every piece of evidence as a link that
   opens the code, the saved drill output, the commit, the pull request or the SonarQube result.
5. Machine: disk, memory, load and battery from the Guard.

It must also open a finished run from its `events.jsonl`, so judges can view it without a shift
running. Say clearly on the page whether it is live or a recording. Once completion is recorded,
show a short morning brief and provide a PDF export of the saved logs and linked local evidence.

## Milestones

1. Project setup: strict TypeScript, lint, tests, `npm run check`, and GitHub Actions running it
   on every pull request. Then the fake Razorpay server, event log and Arsonist. Detects the
   refund bug described above.
2. One full job: the refund bug, from Arsonist to Medic to Fire Marshal, merged after the gate.
3. Saved progress and `npm run plug-test`.
4. Decider and Guard.
5. The SonarQube issue queue, the update queue, the bug hunt queue, Mapper and a simple Reporter. **Trial run, then start the 6-hour shift.**
6. Dashboard. Build it during the shift, in a separate clone, never in the folder that is running.
7. If time allows: Shift Lead, morning cards, Investigator.

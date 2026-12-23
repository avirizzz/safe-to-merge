# Safe to Merge: build spec

**Pitch:** Your tests say the update is fine. Our night crew checks whether that's true.

An overnight crew that takes each outdated library in a real app, compares the app's
behaviour on the old and new version (in normal and outage conditions), has Tirion fix
what breaks, proves the fix, and leaves a merge list for the morning.

## Ground rules

- TypeScript, Node 22.18+, `@future-agi/omega-core`. Never install from the `@omega` scope.
- Plan first, then build one milestone at a time. Commit after each. Keep files small and tested.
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
- Every report, README and video must say that the target has planted bugs, and must count
  planted and real bugs separately. After the shift, the answer key is added to `evals/`.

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

The crew itself is built in interactive Tirion sessions with Claude. **During a shift**, headless
Tirion and the Omega agents both use OpenRouter with a cheap, dated model id. Always pass
`--build-provider-profile "$TIRION_NIGHT_PROFILE" --build-base-model "$TIRION_NIGHT_MODEL"` to
headless Tirion, and refuse to start a shift if either is empty, so that a shift never uses the
Claude plan. Omega's model is
set by `OMEGA_MODEL` in `.env`. Total budget is under 4 US dollars, so: keep prompts short, send
only the files a job needs, pass `--max-model-requests 40`, log the usage of every job, and stop
starting new jobs at `SHIFT_BUDGET_USD`. On a credit or rate-limit error, save, wait and retry;
after three failures, stop cleanly and write the report. Never print keys.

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
- `runs/<date>/report.html`: one page, in this order:
  1. The verdict: "N updates checked. A safe to merge. B fixed. C need you."
  2. One row per update: verdict, what changed, proof.
  3. Bugs found in the app, with before and after. Do not guess which were planted.
  4. Fixes that were rejected, and why.
  5. Questions saved for you, with Yes / No / Always.
- "Always" adds an `allow` rule for the next shift. It can never override `never`.

## Milestones

1. Fake Razorpay server and Arsonist. Detects the refund bug described above.
2. One full job: the refund bug, from Arsonist to Medic to Fire Marshal, merged after the gate.
3. Saved progress and `npm run plug-test`.
4. Decider and Guard.
5. The update queue, the bug hunt queue, Mapper and a simple Reporter. **Trial run, then start the 6-hour shift.**
6. If time allows: Shift Lead, morning cards, Investigator.

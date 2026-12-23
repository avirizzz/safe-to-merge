# Safe to Merge

Your tests say the update is fine. Our night crew checks whether that's true.

Started 23 December 2026 for the WeMakeDevs Night Shift hackathon.
The plan is in [SPEC.md](SPEC.md). How it was built, session by session: [docs/build-log.md](docs/build-log.md).

The crew practises on [payzorray-target](https://github.com/avirizzz/payzorray-target),
a copy of an app built before the hackathon. It contains real bugs, plus 22 planted on
purpose to test the crew. Reports do not say which are which. It never uses real payment keys.

## Status

Works and tested:

- A fake Razorpay server, an event log and the Arsonist, which finds the refund bug with code.
- One full job, run as an Omega workflow with saved progress: Arsonist, Medic, Fire Marshal, merge.
  A real run with the night model fixed the refund bug and merged it after the SonarQube gate
  (about $0.005).
- Two Omega model agents on `OMEGA_MODEL`: the Investigator explains each finding and names the line before the Medic
  starts, and the Reporter writes the report summary from the saved results only. Both log their tokens and cost, count
  against the budget, and are skipped if the model fails.
- A failed SonarQube gate closes that pull request and earns one more attempt on a new branch, with the failed
  conditions and open issues given to Tirion. A second failure is marked "needs a human". Nothing merges unless the gate
  passes on the exact commit.
- `npm run night`: the whole shift loop with a saved deadline, three queues, a heartbeat and a budget.
- `npm run plug-test`: kills the night run midway and checks that no finished step runs twice.
- A morning report rebuilt after every job, and a Guard that logs disk, memory, load and battery.
- A read-only dashboard for live shifts and saved runs.

Not built yet: the Mapper, Decider (`rules.json`), the broad bug-hunt queue, and
Shift Lead. The Guard only logs. Only the payment SDK has a drill,
so every other library says "tests pass, behaviour not checked".

## What each agent does

| Agent | Kind | Job |
|---|---|---|
| Arsonist | Code | Runs the target's refund call under ok, dead, error, hang, lost_reply and garbage, against a fake server, and records requests, status, output and wait time. Code decides pass or fail. |
| Investigator | Omega agent on `OMEGA_MODEL` | Before the Medic: reads the findings and the numbered source lines, explains each one and names the line. Lines the source does not show are dropped. The notes go into the Medic's prompt. No tools, and it cannot edit or merge. |
| Medic | Tirion on the night model | In a clean clone on its own branch: writes a failing test first, then the fix. Two tries each, then "needs a human". SonarQube issues are one-commit jobs with no test. Opens the pull request. |
| Fire Marshal | Code | Checks commit order, that no test was deleted, skipped or weakened, no longer sleeps, no edit outside the job, all tests, the drills again, and the SonarQube gate on the exact commit. Merges only on a pass. If the gate fails, it closes the pull request and the job gets one more attempt on a new branch, with the failed conditions given to the Medic. A gate that times out is not retried. |
| Update checks | Code | Runs the tests (and the drills where one exists) on the old and the new release in a clone with its own `npm ci`, then names the first release that changes anything. Costs nothing. |
| Guard | Code | Every 30 seconds logs disk, memory, load and battery to `runs/<run>/guard.log`. It only logs. |
| Reporter | Omega agent on `OMEGA_MODEL` | Writes the summary at the top of the report from the saved results only, once, when the shift ends. Counts, verdicts and proof links stay code. |
| Report | Code | Rebuilds `runs/<run>/report.html` from the saved results after every job. The Reporter's summary is added when the shift ends. |

New shifts use current SonarQube issues, security first, and the ten library update checks. The
stand-alone refund drill is not queued. Model jobs and update checks take turns. Model jobs stop at
`SHIFT_BUDGET_USD`. After three model failures in a row only code-only work carries on. A job that
fails twice is marked "needs a human". The Investigator and the Reporter are model jobs too: their cost is
logged in `events.jsonl` and counted in the shift's spend.

## Demo from a saved run (no keys)

With Node 22.18+ from this checkout:

```sh
npm run dashboard -- --run 2026-12-23-trial2
```

Open [127.0.0.1:4173/brief](http://127.0.0.1:4173/brief). `--run` pins the page to that saved run, labeled **Recording**. It needs no
`.env`, target checkout, or running crew. Use `--port 4174` if the default port is busy.

1. Start with the **Morning brief**: what changed, what is still open, and how the crew checked it.
   One PR fixed both refund-ID findings. The five-second timeout was not fixed by that job.
2. In **Findings**, open the refused-refund drill and its passing rerun. The brief links to the
   checked commit, SonarQube gate and merged target PR.
3. In **Run log**, choose **Technical logs** for the full entries. The dashboard normalizes display
   wording without changing the saved logs. Trial 2 cost **$0.005252** and did not record Guard data
   or a shift deadline.
4. In the **Morning brief**, choose **Download technical report (PDF)** for the full saved logs,
   source references, and linked local evidence.

### Ask about the run (optional)

```sh
npm run dashboard -- --run 2026-12-23-trial2 --chat
```

Open **Run chat** in the header, click **Summarize this run**, or type a follow-up. The sidebar is
available from every section of the recording and the live console.
Chat uses the repo’s `OPENROUTER_API_KEY` from the environment or `.env`; set
`DASHBOARD_CHAT_MODEL` to pick a different model from the configured `OMEGA_MODEL` (or
`TIRION_NIGHT_MODEL` if `OMEGA_MODEL` is absent). It uses [OpenRouter chat completions](https://openrouter.ai/docs/api/api-reference/chat/create-a-chat-completion).
Only a submitted question sends selected scrubbed events and recent chat to the provider.
Answers can cost money and may be wrong; open the linked log entries to check them. Running
without `--chat` keeps the dashboard offline and requires no credentials.

### Watch a shift

```sh
npm run dashboard -- --port 4174
```

Start it in a separate terminal in the same checkout as the crew, before or after the crew.
Without `--run` it follows the run that is going now, and switches by itself when a new one
starts. The dashboard has two pages. **Live run** (`/`) shows the run that is going now. When nothing is
running it shows the last saved run: whether it finished, when it started and ended, and how long
it ran. That comes from the saved logs, so it survives a restart. **Morning brief** (`/brief`) is
the developer brief for the last finished run, and stays open while a newer run is going.

A live run shows the elapsed time, saved deadline, current job and attempt, agent activity,
recent actions, and Guard telemetry. Source links use the logged commit when available;
otherwise they are labeled current source. **Code changes** links to recorded commits and PR
diffs, not uncommitted edits in worktrees.

Both pages refresh every two seconds. The Morning brief and technical PDF appear only after
a run records completion: the shift's `shift ends:` line, or `summary.json` for a single job.
A timer reaching zero or a crew that stopped partway does not unlock them. The dashboard does
not start the crew, and stopping it does not stop the crew. Add `--no-chat` to run without
OpenRouter.

## Run the crew

    npm ci --ignore-scripts
    cp .env.example .env        # fill in; never commit it
    git config core.hooksPath "$PWD/.githooks"
    npm run check               # types, lint and tests, with a fake model
    npm run plug-test           # kill and restart test, no keys
    npm run night -- --run 2026-12-23-shift1 --hours 6

Run the same `night` command again to resume the same run with the same deadline. The saved state is
`state/<run>/shift.json`; the log, report and evidence are in `runs/<run>/`. The target must sit next
to this repository as `../payzorray-target`. For the full shift report, open
`runs/<run>/report.html` once a job finishes. Standalone trials don't write that file; use
**Morning brief** in the dashboard for those runs.

## Tools used

- **Tirion:** main build tool, and writes every fix during a shift
- **Omega:** runs the workflow steps, with saved progress
- **SonarQube Cloud:** quality gate and the issue queue
- **Claude:** research, planning, repository setup, and planting and checking the test bugs

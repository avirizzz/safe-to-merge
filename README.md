# Safe to Merge

Your tests say the update is fine. Our night crew checks whether that's true.

Started 23 December 2026 for the WeMakeDevs Night Shift hackathon.
The plan is in [SPEC.md](SPEC.md). How it was built, session by session: [docs/build-log.md](docs/build-log.md).

The crew practises on [payzorray-target](https://github.com/avirizzz/payzorray-target),
a copy of an app built before the hackathon. It contains real bugs, plus 22 planted on
purpose to test the crew. Reports do not say which are which. It never uses real payment keys.

## Status

Works and tested (tags `v0.1.0` to `v0.3.0`, then this branch):

- A fake Razorpay server, an event log and the Arsonist, which finds the refund bug with code.
- One full job, run as an Omega workflow with saved progress: Arsonist, Medic, Fire Marshal, merge.
  A real run with the night model fixed the refund bug and merged it after the SonarQube gate
  (about $0.005).
- `npm run night`: the whole shift loop with a saved deadline, three queues, a heartbeat and a budget.
- `npm run plug-test`: kills the night run midway and checks that no finished step runs twice.
- A morning report rebuilt after every job, and a Guard that logs disk, memory and battery.

Not built yet: the Mapper, Investigator, Decider (`rules.json`), Shift Lead, and the dashboard.
The Reporter is code, not a model. Only the payment SDK has a drill, so every other library
says "tests pass, behaviour not checked".

## What each agent does

| Agent | Kind | Job |
|---|---|---|
| Arsonist | Code | Runs the target's refund call under ok, dead, error, hang, lost_reply and garbage, against a fake server, and records requests, status, output and wait time. Code decides pass or fail. |
| Medic | Tirion on the night model | In a clean clone on its own branch: writes a failing test first, then the fix. Two tries each, then "needs a human". SonarQube issues are one-commit jobs with no test. Opens the pull request. |
| Fire Marshal | Code | Checks commit order, that no test was deleted, skipped or weakened, no longer sleeps, no edit outside the job, all tests, the drills again, and the SonarQube gate on the exact commit. Merges only on a pass. |
| Update checks | Code | Runs the tests (and the drills where one exists) on the old and the new release in a clone with its own `npm ci`, then names the first release that changes anything. Costs nothing. |
| Guard | Code | Every 30 seconds logs disk, memory and battery to `runs/<run>/guard.log`. It only logs. |
| Report | Code | Writes `runs/<run>/report.html` from the saved results after every job. |

Queues, in order: the refund bug; the SonarQube issues of the target, security first, one job each;
the ten library updates. Model jobs and update checks take turns. Model jobs stop at
`SHIFT_BUDGET_USD`. After three model failures in a row only code-only work carries on. A job that
fails twice is marked "needs a human".

## How to run it

    npm ci --ignore-scripts
    cp .env.example .env        # fill in; never commit it
    git config core.hooksPath "$PWD/.githooks"
    npm run check               # types, lint and tests, with a fake model
    npm run plug-test           # kill and restart test, no keys
    npm run night -- --run 2026-12-23-shift1 --hours 6

Run the same `night` command again to resume the same run with the same deadline. The saved state is
`state/<run>/shift.json`; the log, report and evidence are in `runs/<run>/`. The target must sit next
to this repository as `../payzorray-target`.

## Tools used

- **Tirion:** main build tool, and writes every fix during a shift
- **Omega:** runs the workflow steps, with saved progress
- **SonarQube Cloud:** quality gate and the issue queue
- **Claude:** research, planning, repository setup, and planting and checking the test bugs

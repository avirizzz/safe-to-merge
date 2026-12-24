<div align="center">

# Safe to Merge

### An overnight maintenance crew that finds issues, writes fixes, and merges only after the required checks pass.

[![Quality Gate](https://sonarcloud.io/api/project_badges/measure?project=avirizzz_safe-to-merge&metric=alert_status)](https://sonarcloud.io/summary/overall?id=avirizzz_safe-to-merge)
[![check](https://github.com/avirizzz/safe-to-merge/actions/workflows/check.yml/badge.svg)](https://github.com/avirizzz/safe-to-merge/actions/workflows/check.yml)
![Built with Tirion](https://img.shields.io/badge/built%20with-Tirion-ff5adc)
![Runs on Omega](https://img.shields.io/badge/runs%20on-Omega%201.9.0-6f42c1)
![Node](https://img.shields.io/badge/node-22.18%2B-3c873a)

**[Demo video](https://youtu.be/7r9BsG8QW1I?si=MRvKNtx5Coq1EryJ)** &nbsp;•&nbsp; **[Hosted dashboard](https://mergesafe-dashboard.vercel.app)** &nbsp;•&nbsp; **[Payzorray test repo](https://github.com/avirizzz/payzorray-target)** &nbsp;•&nbsp; **[SonarQube Cloud](https://sonarcloud.io/summary/overall?id=avirizzz_safe-to-merge)**

</div>

---

## The test project: Payzorray

**[Payzorray](https://github.com/avirizzz/payzorray-target) is another project of mine, a payment application I use as MergeSafe’s test target.** The application and [actual repair PRs](https://github.com/avirizzz/payzorray-target/pulls?q=is%3Apr+is%3Amerged) live there. This repo contains the crew, its workflow, and the run evidence. I seeded some regressions to test the crew on an existing application. The crew received the SonarQube findings, not an answer key. No live payment credentials are used in the test setup.

## For judges: evidence against the 100-point rubric

| Criterion | What to verify |
|---|---|
| **Tirion + SonarQube · 25 points** | Tirion helped build the crew ([build log](docs/build-log.md)) and writes repair candidates headlessly ([runner](src/agents/tirion-runner.ts)). On Payzorray, [PR #60](https://github.com/avirizzz/payzorray-target/pull/60) failed the real SonarQube security gate and was closed. Tirion’s retry, [PR #61](https://github.com/avirizzz/payzorray-target/pull/61), passed the gate and all 68 existing tests before merging. |
| **Omega · 25 points** | Omega runs the Investigator and Reporter, coordinates [the repair workflow](src/workflow/fix-job.ts), and checkpoints completed steps to disk. The [six-hour shift log](runs/2026-12-23-shift1/shift.log) shows actual job handoffs and a restart that kept the original deadline. `npm run plug-test` checks locally that finished work is not repeated after a kill. |
| **Tool integration · 20 points** | A SonarQube finding becomes an Omega job; the Investigator hands evidence to Tirion. The Fire Marshal uses test results and the [quality gate on the exact PR head](src/agents/sonar-gate.ts), not the model’s opinion, to decide whether to merge. Failed checks go back to Tirion for one retry; if the candidate still cannot pass, the job goes to a human. Compare #60 → #61 with the independent behavior rejection in #181 → #182 below. |
| **Would a real team leave this running? · 20 points** | Finding triage and dependency review are recurring maintenance chores. A deadline and model budget bound the shift. Saved outcomes show what merged and what needs a human. The follow-up wallet repair demonstrates why passing tests and a green gate are not enough when an independent behavior check fails. |
| **Demo video · 10 points** | The [submitted video](https://youtu.be/7r9BsG8QW1I?si=MRvKNtx5Coq1EryJ) is the starting point. For a three-minute review, follow the gate rejection and retry, the reproducible pull-the-plug test, and the Morning Brief. The local plug test needs no API keys. |

### Two runs, two kinds of evidence

- **[Six-hour shift Morning Brief](https://mergesafe-dashboard.vercel.app/2026-12-23-shift1/brief.html)** · [recording](https://mergesafe-dashboard.vercel.app/2026-12-23-shift1/recording.html) · [saved log](runs/2026-12-23-shift1/shift.log). This is the long-run evidence. There was one restart; the crew resumed with the original deadline.
- **[Three-hour follow-up trial Morning Brief](https://mergesafe-dashboard.vercel.app/2026-12-23-trial3/brief.html)** · [recording](https://mergesafe-dashboard.vercel.app/2026-12-23-trial3/recording.html) · [seed PR](https://github.com/avirizzz/payzorray-target/pull/128). [PR #181](https://github.com/avirizzz/payzorray-target/pull/181) had a green gate but failed an independent wallet behavior check. [PR #182](https://github.com/avirizzz/payzorray-target/pull/182) passed that check, the existing tests, and SonarQube before merging. This trial included manual queue repairs, restarts, and a ten-minute extension; it is not a second unattended-run claim.

Open **Ask** on either hosted brief to query the saved run logs without signing in.

## The six-hour shift in numbers

| Fixes merged | Left for a human | Libraries checked | Model cost | Run length |
|:---:|:---:|:---:|:---:|:---:|
| **125** | **3** | **10** | **$0.20** | **6 hours** |

Run `2026-12-23-shift1`, 23 December 2026, 17:05 to 23:05 IST.

## The morning brief

What you wake up to. Run it with `npm run dashboard`.

![Morning brief: 125 fixes merged, 3 jobs need a human](docs/brief-1-top.png)

![The night in short, and the 3 jobs that need you](docs/brief-2-needs-you.png)

![What each member of the crew did](docs/brief-3-crew.png)

![SonarQube said no, then yes: PR #60 rejected, PR #61 merged](docs/brief-4-gate.png)

## What got fixed

| By type | | By severity | | By area | |
|---|---:|---|---:|---|---:|
| Reliability bugs | 79 | Critical | 20 | Planted small files | 84 |
| Security vulnerabilities | 25 | Major | 93 | Frontend | 27 |
| Code smells | 21 | Minor | 12 | Backend | 14 |

* **50 files** changed across **27 SonarQube rules**.
* A typical fix took **2 minutes 26 seconds** (median), from job start to merge.
* **14.1 million** input tokens and **0.26 million** output tokens in the fix jobs.
* All 10 libraries passed their tests on the old and new release. Only `razorpay` was also checked with failure drills, and it behaved the same.
* Every result is saved in [results/](runs/2026-12-23-shift1/results), with its issue, pull request and commit. The full report is [report.html](runs/2026-12-23-shift1/report.html).

## What it does

A green test run does not mean a change is safe. Safe to Merge works through a queue of SonarQube issues and library updates while you sleep. Every fix is written by Tirion, checked by code, and merged only if the SonarQube quality gate passes on that exact commit.

## How one fix works

```mermaid
flowchart LR
    Q[SonarQube issue] --> I[Investigator<br/>Omega agent]
    I --> M[Medic<br/>Tirion]
    M --> F[Fire Marshal<br/>code]
    F -->|tests and gate pass| G[Merge]
    F -->|gate fails| R[One retry<br/>with the failed conditions]
    R --> F
    F -->|fails again| H[Left for a human]
```

| Agent | Kind | Job |
|---|---|---|
| [Investigator](src/agents/investigator.ts) | Omega agent | Reads the finding and the source lines, explains the cause, names the line. No tools. |
| [Medic](src/agents/medic.ts) | Tirion | Writes the fix in a clean clone on its own branch and opens a pull request. |
| [Fire Marshal](src/agents/fire-marshal.ts) | Code | Rejects edits outside the job, weakened tests and longer timeouts. Runs all tests. Waits for the gate. Merges. |
| [Arsonist](src/agents/arsonist.ts) | Code | Breaks the payment refund call on purpose and records what the app does. |
| [Update checks](src/agents/updates.ts) | Code | Runs tests on the old and new release of 10 libraries. |
| [Reporter](src/report/reporter.ts) | Omega agent | Writes the morning summary from saved results only. |
| [Guard](src/workflow/guard.ts) | Code | Logs disk, memory, load and battery every 30 seconds. |

## How we used each tool

### Tirion

**To build the crew**

* Tirion wrote the code under `src/` and `test/`, the lint and TypeScript config and the CI workflow.
* Session `sess_9f83f60e37e2827c`, with Claude Sonnet 5.5 and GPT 6.2 Sol as models.
* 53 commits carry a `Built-with: Tirion` trailer. Each session is recorded in [docs/build-log.md](docs/build-log.md).

**To write every night fix**

The crew calls Tirion headless ([tirion-runner.ts](src/agents/tirion-runner.ts)):

```sh
tirion --cd <clean clone> --mode build \
  --prompt-permission-mode fail-on-ask \
  --timeout 1200 --max-model-requests 40 \
  --format result-json --result-file <file> \
  --build-provider-profile <night profile> \
  --build-base-model deepseek/deepseek-v4.1-flash-1214 \
  --prompt "<one SonarQube issue>"
```

* `fail-on-ask` means a run never stops to wait for a person.
* Tirion gets only the variables it needs. The Sonar token is not passed to it.
* Tokens and cost are read from the result file and counted against the night budget.

### Omega (`@future-agi/omega-core`)

| Omega feature | Where | Why |
|---|---|---|
| `defineWorkflow`, `toolStep` | [fix-job.ts](src/workflow/fix-job.ts) | Each fix is a workflow: investigate, fix, check, retry, merge. |
| `createWorkflowCheckpointer`, `FileWorkflowRunStore` | [fix-job.ts](src/workflow/fix-job.ts) | Finished steps are saved to disk and skipped after a restart. |
| `createOmega`, `tool` | [fix-job.ts](src/workflow/fix-job.ts) | Each step is a registered tool. |
| `runAgent` | [omega-agents.ts](src/agents/omega-agents.ts) | Runs the Investigator and the Reporter. |

The outer night loop ([night.ts](src/workflow/night.ts)) is plain TypeScript: queue, deadline, budget and heartbeat.

### SonarQube Cloud

1. **Work queue.** Open bugs, vulnerabilities, code smells and security hotspots become jobs ([sonar-jobs.ts](src/agents/sonar-jobs.ts)).
2. **Merge gate.** The crew waits until the analysis matches the head commit of the pull request, then merges that exact commit ([sonar-gate.ts](src/agents/sonar-gate.ts)). An old green result does not count.
3. **Feedback.** On a failed gate the failed conditions and open issues go back to Tirion for one more try.
4. **This repo.** Its own quality gate is shown by the badge above.

**The gate at work:** [PR #60](https://github.com/avirizzz/payzorray-target/pull/60) failed with `new_security_rating is 2` and was closed. The crew retried and [PR #61](https://github.com/avirizzz/payzorray-target/pull/61) passed and was merged, with no human input.

## Survives a pulled plug

State is written to disk after every step. The same command resumes the same run with the same deadline, count and spend.

```sh
npm run plug-test
```

This kills the crew in the middle of a job, starts it again and fails if any finished step ran twice. It uses a fake model, so it needs no keys.

## Safety rules

* Merge only after tests pass and the quality gate passes on the exact commit.
* A night fix may change one source file. Deleted or skipped tests are rejected.
* A job that fails twice is left for a human.
* Model work stops at the budget, or after 3 model failures in a row.
* Real Razorpay keys are refused at startup.
* Git hooks block commits and pushes that contain secrets.

## Run it

Needs Node 22.18 or newer, Git, the GitHub CLI and Tirion. The target repo must sit next to this one.

```sh
git clone https://github.com/avirizzz/safe-to-merge
git clone https://github.com/avirizzz/payzorray-target
(cd payzorray-target && npm ci --ignore-scripts)
cd safe-to-merge
npm ci --ignore-scripts
cp .env.example .env            # fill in, never commit
git config core.hooksPath "$PWD/.githooks"
```

| Command | What it does | Keys needed |
|---|---|:---:|
| `npm run plug-test` | Kill and resume test | No |
| `npm run dashboard -- --run 2026-12-23-shift1` | Replay the saved night at `127.0.0.1:4173` | No |
| `npm run night -- --run <name> --hours 6` | Start or resume a night | Yes |
| `npm run check` | Types, lint, tests | No |

`npm run check` expects the target at the commit that still has the refund bug: `git -C ../payzorray-target checkout a61f82c4e0f343349ee280494407dc9faf49359b`. Switch it back to `main` before a night run.

Settings in [.env.example](.env.example): `SONAR_TOKEN`, `SONAR_ORG`, `SONAR_PROJECT_KEY`, `OPENROUTER_API_KEY`, `OMEGA_MODEL`, `SHIFT_BUDGET_USD`, `TIRION_NIGHT_PROFILE`, `TIRION_NIGHT_MODEL`.

## What happened during the run

| Time (IST) | Event |
|---|---|
| 17:05 | Run started. 112 fix jobs and 10 library checks queued. |
| 17:17 | We restarted the run once. It resumed with the same deadline, count and spend. |
| 18:05 | We pushed 96 more planted issues to the target. We did not stop or prompt the crew. |
| 21:08 | First queue empty. The crew found the new issues itself and queued 68 jobs. |
| 23:05 | Deadline reached: 125 fixes merged, 3 left for a human, 17 still queued. |

The target contains bugs planted on purpose to test the crew: 22 at import and 192 small code issues added on 23 December.

## Honest limits

* **A green gate is not proof.** The six-hour baseline did not require a new test for each SonarQube fix. We checked the planted files with a separate script, written outside Tirion: of 54 merged behaviour fixes, 10 passed the gate but were still wrong. For example, `markOrderDone` lost the warning by deleting the line, so it no longer marks anything done.
* The test-first path (failing test, then fix) is used for the refund bug ([PR #1](https://github.com/avirizzz/payzorray-target/pull/1), trial run), not for night SonarQube fixes.
* Some SonarQube issues shared a job ID, so they were skipped.
* Only the payment library has a failure drill. Other libraries are reported as "tests pass, behaviour not checked".
* Not built yet: Mapper, Decider, bug hunt queue, Shift Lead. The Guard only logs.

**Next:** require a failing test for every bug fix, use the full issue key as the job ID, run tests in an Omega sandbox.

## Project layout

```
src/agents/      one file per agent
src/workflow/    night loop, fix job, saved state, event log
src/drills/      fake payment server and failure drills
src/dashboard/   read-only live view and morning brief
src/report/      HTML report
runs/            logs and evidence from real runs
test/            unit tests and the plug test
```

Plan: [SPEC.md](SPEC.md). Decisions: [docs/decisions.md](docs/decisions.md). Commit rules: [CONTRIBUTING.md](CONTRIBUTING.md).

Claude, outside Tirion, helped with research, the plan, repository setup, git hooks, planting test bugs, code review, the check script and this README.

Built for the WeMakeDevs Night Shift hackathon, 23 December 2026.

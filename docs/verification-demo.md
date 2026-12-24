# Short verification demo

The six-hour shift is a separate recording: [shift log](../runs/2026-12-23-shift1/shift.log),
[report](../runs/2026-12-23-shift1/report.html), and the Morning brief. The commands below do not start a
shift or write to `runs/2026-12-23-shift1`. They do not publish or merge a GitHub pull request.

## Omega: score the decisions, then unplug the runner

```sh
npm run demo:omega
npm run plug-test
```

The first command runs Omega's `evaluateWorkflow` on the same job workflow the crew uses. Model replies,
SonarQube API responses, and GitHub operations are scripted fixtures. Omega scores the node order and merge
decision; the demo separately checks the Investigator's actual handoff, PR operation counts, retry prompt,
and which tested commit would be merged. The numbers are from the local fixture, not a claim about GitHub.

| Case | Expected decision |
| --- | --- |
| First gate red, second gate green on the retry head | Close the first PR; merge only the retry |
| Gate green for a different commit | Hold without another model call |
| Green gate and passing tests, but the patch stops mutating the input | Legacy policy would merge |
| Same patch with the independent behavior check enabled | Hold: the caller's array would no longer be sorted in place |
| Archived order-completion regression, repeated on retry | Hold both green-but-wrong candidates; needs a human |
| Archived order-completion regression, then a corrected retry | Reject the first candidate; approve only the checked retry |
| Correct order-completion control | Approve on the first attempt |

The ranking example is a small reproduction. The order example replays the `markOrderDone` hunk from
[PR #26](https://github.com/avirizzz/payzorray-target/pull/26) (`17fed104` → `bda92894`): the comparison was
removed, but the order still wasn't marked done. The [archived job result](../runs/2026-12-23-shift1/results/sonar-ttto6wpv1v.json)
records 68 passing tests and a green gate. The corrected candidate in the demo is scripted, not a new
Tirion or SonarQube Cloud run. Registered rule and file contracts run outside the candidate checkout;
unrelated jobs keep their existing policy. The receipt shows both candidates,
the behavior verdict, the exact-head gate decision, and whether a merge was requested.

The plug test first checks that finished work is not repeated and the original deadline is kept. A second
kill lands after the Medic saved a tested commit but before publishing; the restarted Omega step reuses
the same SHA and accounted model usage without another Tirion call. Finally, the test kills the worker
after a local publisher records an accepted merge, before Omega saves the job result.
On restart the worker reads the publisher's persisted state: the expected head is recovered; wrong or
missing evidence is held for a person. In all three cases there are zero duplicate merge requests and
zero repeated model calls. These are local crash tests, not claims of exactly-once GitHub operations.

## Audit the real patches and verify the live finding

```sh
npm run demo:audit     # reads the sibling target's existing Git objects and the saved shift results
npm run demo:closure   # read-only GitHub and SonarQube verification for archived PR #61
```

The audit replays four selected historical commits: the two broken `markOrderDone` and `firstPayoutMatch`
changes and the two correct order-sum and order-count controls. It counts old and new wrong accepts
and wrong holds. The old verdicts come from the recorded shift; this is not a fresh SonarQube scan or
an estimate across all 54 previously audited fixes. Pass a different local target checkout path after `--`
if the Git objects are elsewhere.

The closure command reports the recorded PR gate, verifies the merged head via GitHub, then checks the
original issue against a stable SonarQube main analysis containing that merge. Archived PR #61 was
confirmed fixed on main. To recheck another merged job on the same target, pass its saved result JSON
path after `--`. Missing evidence, an open issue, and a stale analysis are not passes. This does not write
back to GitHub or SonarQube and is not a fresh run of the new workflow.

## Three-hour reliability trial

[Trial 3](../runs/2026-12-23-trial3/report.html) is separate from the six-hour run. Six reliability
regressions were seeded on target `main` in [PR #128](https://github.com/avirizzz/payzorray-target/pull/128).
The crew received SonarQube findings, not an answer key. The seed commit is not a repair. The
[shift log](../runs/2026-12-23-trial3/shift.log) records the manual queue repairs, restarts, and ten-minute
extension. This trial is not a second unattended-run claim.

For a live example, [PR #181](https://github.com/avirizzz/payzorray-target/pull/181) passed the SonarQube
gate but failed the independent wallet behavior check. [PR #182](https://github.com/avirizzz/payzorray-target/pull/182)
passed the behavior check, the existing suite, and the gate before merging.

## Tirion + SonarQube: review the same candidate without changing it

Set `SONAR_DEMO_ORG` and `SONAR_DEMO_MCP_TOKEN` in the shell before launching. The latter is a SonarQube Cloud
user token; do not pass it as a command argument. This demo uses the EU endpoint, accepts no patch path, and
sends only the two lines of the ranking fixture as review input. It expects a working Claude route in Tirion
(`claude-plan` / `claude-sonnet-5-5` by default, overridable with `TIRION_REVIEW_PROFILE` and
`TIRION_REVIEW_MODEL`). It does not load `.env` or save any MCP settings.

```sh
npm run demo:review
```

The official SonarQube MCP connection is read-only and exposes only `show_rule` to this session. A model
claim is not proof of a lookup: the command requires the successful tool call as well as a structured review.
That review is advisory. The recorded [rejected PR #60](https://github.com/avirizzz/payzorray-target/pull/60)
and [merged retry #61](https://github.com/avirizzz/payzorray-target/pull/61) remain the evidence for a real
SonarQube gate changing a merge decision.

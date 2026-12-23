# Milestone 2 plan: the refund bug, Arsonist to Medic to Fire Marshal

Goal: one full job on the refund bug in `payzorray-target`, run as an Omega workflow with saved
progress. The fix is written by Tirion on its own branch, proved by code, and merged only after
its SonarQube quality gate passes on that exact commit. Nothing is pushed to `main`.

## Steps of the workflow (one tool step each)

1. `arsonist`: run the refund drills on the untouched target. Output: findings.
2. `medic`: clone the target into `.worktrees/<job>`, branch `fix/refused-refund`. Tirion writes a
   failing test first (code checks that it fails, and that nothing else changed), then the fix
   (code checks that the test passes and no test changed). Two tries per phase, then
   "needs a human". Pushes the branch and opens a pull request that links the evidence.
3. `fire_marshal`: code only. Same conditions on the fix, whole test suite, no skipped, deleted or
   weakened tests, no longer sleeps, no edit outside the job, then the SonarQube gate on the head
   commit. A rejected fix gets a comment and its pull request is closed.
4. `merge`: merges the pull request only if the verdict is a pass, pinned to the checked commit.

Each step returns everything the next one needs, so a restart with the same `threadId` continues
from the last finished step. Progress is kept by `FileWorkflowRunStore` through
`createWorkflowCheckpointer`.

## Build order (one commit and push each)

1. Plan and decisions.
2. Run folders for a named run, and a `phase` for Arsonist drills (before and after a fix).
3. Tirion runner: night profile and model checks, headless call, tokens and cost.
4. Medic.
5. Fire Marshal.
6. GitHub and SonarQube publisher.
7. Workflow, command and an end-to-end test with a fake model.
8. One real run with the night model. Its folder is `runs/<date>-<name>`, apart from test runs.
9. Build log, then the pull request. Stop when its checks pass; do not merge.

## Tests

Tests use a fake Tirion runner that edits files the way a model would, a fake publisher and no
network. They never use the night model.

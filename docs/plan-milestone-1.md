# Milestone 1 plan: setup, fake Razorpay, event log, Arsonist

Goal: the Arsonist detects the refund bug in `../payzorray-target`. In
`refundOneTimePayment` (`src/services/payments/razorpay.js`), a refused refund is still
reported as SUCCESS with a made-up refund id. `npm run check` passes and a pull request is open.

## Steps (one commit and push each)

1. `docs: plan milestone 1` - this plan and `decisions.md`.
2. `chore: add strict typescript, lint and check` - `package.json`, `tsconfig.json`,
   `eslint.config.js`, lockfile. `npm run check` = typecheck, lint, tests.
3. `ci: run npm run check on pull requests` - GitHub Actions workflow.
4. `feat: add event log` - `src/workflow/event-log.ts` appends JSON lines to
   `runs/<date>/events.jsonl`, with the evidence shape from the spec. It scrubs keys, emails and
   phone numbers.
5. `feat: add fake razorpay server` - `src/drills/fake-razorpay.ts`. Serves payment fetch and
   refund. Has one condition per run: ok, dead, error, hang, lost_reply, garbage. It records
   every request (method, path, body, time) and every refund it really issued.
6. `feat: run target calls against the fake server` - `src/drills/run-drill.ts` starts the fake
   server, then runs one target call in a child Node process. The child preloads a harness that
   points the Razorpay SDK at the fake server. The child is killed after 5 seconds.
   `payzorray-target` is never edited.
7. `feat: detect refused refunds` - `src/drills/checks.ts` and `src/agents/arsonist.ts`. Code
   decides pass or fail: a result of SUCCESS with a refund id the server never issued is a
   finding. Each finding is logged with evidence. A call that is still running after 5 seconds is
   also a finding. Run via `npm run arsonist`.
8. `docs: save arsonist run on the refund bug` - the finished run under `runs/2026-12-23/`.
9. Open the pull request, wait for the checks.

## Conditions

`ok`, `dead` (connection dropped), `error` (HTTP 400, refund refused), `hang` (no reply),
`lost_reply` (refund made, reply dropped), and `garbage` (200 with a body that is not JSON).
The fake server already refuses a second full refund, but the `twice` drill itself waits for
milestone 5, when the Mapper supplies the calls.

## Safety

- The child gets fake keys only. The Arsonist refuses to start if a real Razorpay key is in the
  environment, and the harness blocks any host other than the fake server.
- Tests use no network beyond 127.0.0.1 and no model.
- Only `safe-to-merge` and `../payzorray-target` are read.

## Out of scope here

Mapper, Medic, Fire Marshal, saved progress, Decider, Guard, queues, dashboard. The call list
is fixed in code for now (one call: `refundOneTimePayment`).

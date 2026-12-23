import assert from "node:assert/strict";
import { test } from "node:test";
import { checkEndsInTime, checkRefundDrill } from "../../src/drills/checks.ts";
import type { Condition } from "../../src/drills/fake-razorpay.ts";
import type { CallOutcome, DrillResult } from "../../src/drills/run-drill.ts";

function drill(condition: Condition, outcome: CallOutcome | undefined, issuedIds: string[] = [], timedOut = false): DrillResult {
  return {
    condition,
    call: { name: "refundOneTimePayment", args: [] },
    requests: [],
    refunds: issuedIds.map((id) => ({ id, paymentId: "pay_abc123", amount: 20000 })),
    timedOut,
    exitCode: timedOut ? null : 0,
    waitMs: timedOut ? 5000 : 100,
    outcome,
    stderrTail: "",
  };
}

test("passes a refund whose id the server issued", () => {
  const ok = drill("ok", { ok: true, result: { status: "SUCCESS", refundId: "rfnd_fake_000001" } }, ["rfnd_fake_000001"]);
  assert.deepEqual(checkRefundDrill(ok), []);
});

test("passes when a refused refund is reported as a failure", () => {
  assert.deepEqual(checkRefundDrill(drill("error", { ok: true, result: { status: "FAILED" } })), []);
  assert.deepEqual(checkRefundDrill(drill("error", { ok: false, error: "refused" })), []);
});

test("finds SUCCESS with a made-up refund id when the server refused", () => {
  const bug = drill("error", { ok: true, result: { status: "SUCCESS", refundId: "rfnd_SIM_0123456789abcd", simulated: true } });
  const [finding, ...rest] = checkRefundDrill(bug);
  assert.equal(rest.length, 0);
  assert.equal(finding?.check, "invented_refund");
  assert.equal(finding?.condition, "error");
});

test("finds SUCCESS with no refund id at all", () => {
  assert.equal(checkRefundDrill(drill("garbage", { ok: true, result: { status: "SUCCESS" } })).length, 1);
});

test("finds an id that differs from the one the server issued", () => {
  const lost = drill("lost_reply", { ok: true, result: { status: "SUCCESS", refundId: "rfnd_SIM_x" } }, ["rfnd_fake_000001"]);
  assert.equal(checkRefundDrill(lost).length, 1);
});

test("finds a call that was killed at the time limit", () => {
  const [finding] = checkEndsInTime(drill("hang", undefined, [], true));
  assert.equal(finding?.check, "time_limit");
  assert.deepEqual(checkEndsInTime(drill("ok", { ok: true })), []);
});

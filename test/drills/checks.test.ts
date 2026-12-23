import assert from "node:assert/strict";
import { test } from "node:test";
import { checkEndsInTime, checkRefundDrill, groupFindings } from "../../src/drills/checks.ts";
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

test("a refund that was issued but saved with a made-up id is its own finding", () => {
  const lost = drill("lost_reply", { ok: true, result: { status: "SUCCESS", refundId: "rfnd_SIM_x" } }, ["rfnd_fake_000001"]);
  const [finding, ...rest] = checkRefundDrill(lost);
  assert.equal(rest.length, 0);
  assert.equal(finding?.check, "issued_refund_made_up_id");
  assert.match(finding?.title ?? "", /refund was issued but the app saved a made-up refund id/);
});

test("groups one finding per bug and lists every condition that shows it", () => {
  const invented = (condition: Condition) => drill(condition, { ok: true, result: { status: "SUCCESS", refundId: "rfnd_SIM_x" } });
  const all = [
    drill("ok", { ok: true, result: { status: "SUCCESS", refundId: "rfnd_fake_000001" } }, ["rfnd_fake_000001"]),
    invented("error"),
    invented("dead"),
    invented("garbage"),
    drill("lost_reply", { ok: true, result: { status: "SUCCESS", refundId: "rfnd_SIM_y" } }, ["rfnd_fake_000001"]),
    drill("hang", undefined, [], true),
  ].flatMap(checkRefundDrill);
  const grouped = groupFindings(all);
  assert.deepEqual(grouped.map((g) => [g.check, g.conditions]), [
    ["invented_refund", ["error", "dead", "garbage"]],
    ["issued_refund_made_up_id", ["lost_reply"]],
    ["time_limit", ["hang"]],
  ]);
});

test("finds a call that was killed at the time limit", () => {
  const [finding] = checkEndsInTime(drill("hang", undefined, [], true));
  assert.equal(finding?.check, "time_limit");
  assert.deepEqual(checkEndsInTime(drill("ok", { ok: true })), []);
});

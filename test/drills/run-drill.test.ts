import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { defaultTargetDir, runDrill } from "../../src/drills/run-drill.ts";

// The target is a sibling repo that CI does not have, so these tests run only where it exists.
const skip = existsSync(defaultTargetDir) ? false : "../payzorray-target is not present";
const refundCall = { name: "refundOneTimePayment", args: ["pay_abc123", 200, "order_1"] };

test("ok: the call reaches the fake server and gets a real refund id", { skip }, async () => {
  const drill = await runDrill({ condition: "ok", call: refundCall });
  assert.equal(drill.timedOut, false);
  assert.equal(drill.refunds.length, 1);
  assert.equal(drill.refunds[0]?.amount, 20000);
  assert.deepEqual(drill.requests.map((r) => `${r.method} ${r.path}`), ["POST /v1/payments/pay_abc123/refund"]);
  assert.equal(drill.outcome?.ok, true);
});

test("error: the server refuses and issues no refund", { skip }, async () => {
  const drill = await runDrill({ condition: "error", call: refundCall });
  assert.equal(drill.refunds.length, 0);
  assert.equal(drill.requests.length, 1);
  assert.equal(drill.outcome?.ok, true);
});

test("hang: the child is killed at the time limit", { skip }, async () => {
  const drill = await runDrill({ condition: "hang", call: refundCall, timeoutMs: 1000 });
  assert.equal(drill.timedOut, true);
  assert.equal(drill.outcome, undefined);
  assert.ok(drill.waitMs >= 900 && drill.waitMs < 3000, `waited ${drill.waitMs} ms`);
});

test("an unknown function is reported, not thrown", { skip }, async () => {
  const drill = await runDrill({ condition: "ok", call: { name: "noSuchFunction", args: [] } });
  assert.equal(drill.outcome?.ok, false);
  assert.match(drill.outcome?.error ?? "", /noSuchFunction/);
});

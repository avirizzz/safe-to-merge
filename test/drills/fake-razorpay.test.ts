import assert from "node:assert/strict";
import { test } from "node:test";
import { startFakeRazorpay } from "../../src/drills/fake-razorpay.ts";
import type { Condition } from "../../src/drills/fake-razorpay.ts";

async function withServer(condition: Condition, run: (fake: Awaited<ReturnType<typeof startFakeRazorpay>>) => Promise<void>) {
  const fake = await startFakeRazorpay({ condition, paymentAmount: 50000 });
  try {
    await run(fake);
  } finally {
    await fake.close();
  }
}

function refund(url: string, amount: number) {
  return fetch(`${url}/v1/payments/pay_abc123/refund`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ amount }),
    signal: AbortSignal.timeout(500),
  });
}

test("ok: fetches a payment and refunds it", () =>
  withServer("ok", async ({ url, refunds, requests }) => {
    const payment = await fetch(`${url}/v1/payments/pay_abc123`);
    assert.equal(((await payment.json()) as { status: string }).status, "captured");
    const res = await refund(url, 20000);
    const body = (await res.json()) as { id: string };
    assert.equal(res.status, 200);
    assert.deepEqual(refunds.map((r) => r.id), [body.id]);
    assert.deepEqual(requests.map((r) => `${r.method} ${r.path}`), ["GET /v1/payments/pay_abc123", "POST /v1/payments/pay_abc123/refund"]);
  }));

test("error: refuses with 400 and issues nothing", () =>
  withServer("error", async ({ url, refunds }) => {
    const res = await refund(url, 20000);
    assert.equal(res.status, 400);
    assert.equal(refunds.length, 0);
  }));

test("dead: drops the connection and issues nothing", () =>
  withServer("dead", async ({ url, refunds, requests }) => {
    await assert.rejects(refund(url, 20000));
    assert.equal(refunds.length, 0);
    assert.equal(requests.length, 1);
  }));

test("hang: never replies", () =>
  withServer("hang", async ({ url }) => {
    await assert.rejects(refund(url, 20000));
  }));

test("lost_reply: makes the refund but drops the reply", () =>
  withServer("lost_reply", async ({ url, refunds }) => {
    await assert.rejects(refund(url, 20000));
    assert.equal(refunds.length, 1);
  }));

test("garbage: answers 200 with a body that is not JSON", () =>
  withServer("garbage", async ({ url, refunds }) => {
    const res = await refund(url, 20000);
    assert.equal(res.status, 200);
    await assert.rejects(res.json());
    assert.equal(refunds.length, 0);
  }));

test("the same full refund sent twice at once is refunded once", () =>
  withServer("ok", async ({ url, refunds }) => {
    const [a, b] = await Promise.all([refund(url, 50000), refund(url, 50000)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 400]);
    assert.equal(refunds.length, 1);
  }));

test("refuses an amount that is zero, negative or more than the payment", () =>
  withServer("ok", async ({ url, refunds }) => {
    for (const amount of [0, -5, 50001]) assert.equal((await refund(url, amount)).status, 400);
    assert.equal(refunds.length, 0);
  }));

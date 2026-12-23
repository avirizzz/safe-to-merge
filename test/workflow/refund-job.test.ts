import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { defaultTargetDir } from "../../src/drills/run-drill.ts";
import { eventsPath, readEvents } from "../../src/workflow/event-log.ts";
import { runRefundJob } from "../../src/workflow/refund-job.ts";
import { fakePublisher, fakeRunner, write } from "../helpers/fakes.ts";

// Runs the real target in a clone, which CI has since it checks the target out.
const skip = existsSync(defaultTargetDir) ? false : "../payzorray-target is not present";
const scratch = mkdtempSync(join(tmpdir(), "refund-job-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const SOURCE = "src/services/payments/razorpay.js";
const TEST_FILE = "src/services/payments/__tests__/razorpay.refund.test.js";

// What a model would write: a test that fails on the bug, using a fake SDK.
const refundTest = (wt: string) =>
  write(wt, TEST_FILE, `const test = require('node:test');
const assert = require('node:assert');
process.env.RAZORPAY_KEY_ID = 'fake_key_id';
process.env.RAZORPAY_KEY_SECRET = 'fake_key_secret';
let behaviour = 'throw';
class FakeRazorpay {
  constructor() {
    this.payments = { refund: async () => { if (behaviour === 'throw') throw { statusCode: 400, error: { description: 'refused' } }; return {}; } };
  }
}
const sdk = require.resolve('razorpay');
require.cache[sdk] = { id: sdk, filename: sdk, loaded: true, exports: FakeRazorpay };
const { refundOneTimePayment } = require('../razorpay');

test('a refused refund is reported as FAILED, not as a made-up success', async () => {
  behaviour = 'throw';
  const result = await refundOneTimePayment('pay_1', 200, 'order_1');
  assert.strictEqual(result.status, 'FAILED');
  assert.strictEqual(result.refundId, null);
});

test('a reply without a refund id is reported as FAILED', async () => {
  behaviour = 'empty';
  const result = await refundOneTimePayment('pay_1', 200, 'order_1');
  assert.strictEqual(result.status, 'FAILED');
});
`);

// What a model would change in the source: report the failure instead of inventing an id.
function refundFix(wt: string): void {
  const file = join(wt, SOURCE);
  const lines = readFileSync(file, "utf8").split("\n");
  const ok = lines.findIndex((l) => l.includes("refundId: refund.id"));
  const bad = lines.findIndex((l) => l.includes("rfnd_SIM_"));
  assert.ok(ok > 0 && bad > 0, "the bug is where the test expects it");
  lines[bad] = "    return { status: 'FAILED', amount: amountInr, refundId: null, simulated: false, error: error.message };";
  lines.splice(ok, 0, "    if (!refund || !refund.id) return { status: 'FAILED', amount: amountInr, refundId: null, simulated: false, error: 'Razorpay returned no refund id' };");
  writeFileSync(file, lines.join("\n"));
}

test("the refund job runs from Arsonist to merge with a fake model", { skip, timeout: 240_000 }, async () => {
  const publisher = fakePublisher();
  const runner = fakeRunner([refundTest, refundFix]);
  const runsDir = join(scratch, "runs");
  const stateDir = join(scratch, "state");
  const state = await runRefundJob({ runId: "2026-12-30-test", runsDir, stateDir, targetDir: defaultTargetDir, worktree: join(scratch, "wt"), runner, publisher });

  assert.ok(state.arsonist?.findings.some((f) => f.check === "invented_refund"));
  assert.equal(state.medic?.status, "fixed");
  assert.equal(state.marshal?.pass, true, JSON.stringify(state.marshal));
  assert.equal(state.merged, true);
  assert.deepEqual(publisher.calls.map((c) => c.split(" ")[0]), ["push", "open", "gate", "comment", "merge"]);
  assert.equal(runner.requests.length, 2);

  const events = readEvents(eventsPath(runsDir, "2026-12-30-test"));
  assert.deepEqual([...new Set(events.map((e) => e.agent))], ["arsonist", "medic", "fire-marshal"]);
  assert.deepEqual(events.map((e) => e.id), events.map((_, i) => i + 1));
  const drills = join(runsDir, "2026-12-30-test", "drills");
  assert.ok(existsSync(join(drills, "refund-error.json")) && existsSync(join(drills, "after-refund-error.json")));
  assert.ok(existsSync(join(stateDir, "2026-12-30-test", "refund.progress.json")));
});

test("nothing is fixed when the Arsonist finds no refund bug", { skip, timeout: 120_000 }, async () => {
  // A clone that already has the fix: the target as the first job leaves it.
  const publisher = fakePublisher();
  const fixedTarget = join(scratch, "fixed-target");
  const first = fakeRunner([refundTest, refundFix]);
  await runRefundJob({ runId: "2026-12-30-first", runsDir: join(scratch, "r1"), stateDir: join(scratch, "s1"), targetDir: defaultTargetDir, worktree: fixedTarget, runner: first, publisher });
  const second = fakeRunner([]);
  const none = fakePublisher();
  const state = await runRefundJob({ runId: "2026-12-30-second", runsDir: join(scratch, "r2"), stateDir: join(scratch, "s2"), targetDir: fixedTarget, worktree: join(scratch, "wt2"), runner: second, publisher: none, threadId: "other" });
  assert.deepEqual(state.medic, { status: "nothing_to_fix" });
  assert.equal(state.merged, false);
  assert.equal(second.requests.length, 0);
  assert.deepEqual(none.calls, []);
});

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { runArsonist } from "../../src/agents/arsonist.ts";
import { defaultTargetDir } from "../../src/drills/run-drill.ts";
import { readEvents } from "../../src/workflow/event-log.ts";

// Runs the real target, which CI does not have.
const skip = existsSync(defaultTargetDir) ? false : "../payzorray-target is not present";
const runsDir = mkdtempSync(join(tmpdir(), "arsonist-"));
after(() => rmSync(runsDir, { recursive: true, force: true }));

test("detects the refund bug: a refused refund is reported as SUCCESS", { skip }, async () => {
  const report = await runArsonist({ date: "2026-12-23", runsDir, conditions: ["ok", "error"] });
  const invented = report.findings.filter((f) => f.check === "invented_refund");
  assert.deepEqual(invented.map((f) => f.conditions), [["error"]]);

  const failed = readEvents(report.eventsPath).filter((e) => e.state === "failed");
  assert.equal(failed.length, 1);
  assert.deepEqual(failed[0]?.evidence.map((e) => e.kind), ["drill", "code"]);
  assert.equal(failed[0]?.file, "src/services/payments/razorpay.js");
});

test("a phase keeps the before and after drills apart", { skip }, async () => {
  const before = await runArsonist({ date: "2026-12-25", runsDir, conditions: ["ok"] });
  const after = await runArsonist({ date: "2026-12-25", runsDir, conditions: ["ok"], phase: "after" });
  assert.equal(before.eventsPath, after.eventsPath);
  assert.ok(existsSync(join(runsDir, "2026-12-25", "drills", "refund-ok.json")));
  assert.ok(existsSync(join(runsDir, "2026-12-25", "drills", "after-refund-ok.json")));
});

test("the ok condition has no findings and is logged as proven", { skip }, async () => {
  const report = await runArsonist({ date: "2026-12-24", runsDir, conditions: ["ok"] });
  assert.deepEqual(report.findings, []);
  const done = readEvents(report.eventsPath).filter((e) => e.state === "done");
  assert.ok(done.every((e) => e.evidence.length > 0));
});

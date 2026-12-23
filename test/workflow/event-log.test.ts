import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { eventsPath, isProven, openEventLog, readEvents, scrub } from "../../src/workflow/event-log.ts";

const dir = mkdtempSync(join(tmpdir(), "events-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const fixedNow = () => new Date("2026-12-23T16:02:11.120Z");

test("appends one JSON line per event with rising ids", () => {
  const path = eventsPath(dir, "2026-12-23");
  const log = openEventLog(path, fixedNow);
  const first = log.append({ agent: "arsonist", job: "refunds", state: "started", message: "Starting" });
  const second = log.append({
    agent: "arsonist",
    job: "refunds",
    state: "done",
    message: "Found a bug",
    file: "src/services/payments/razorpay.js",
    line: 242,
    evidence: [{ kind: "drill", label: "error condition", ref: "runs/2026-12-23/drill.json" }],
  });
  assert.equal(first.id, 1);
  assert.equal(second.id, 2);
  assert.equal(second.at, "2026-12-23T16:02:11.120Z");
  assert.equal(readFileSync(path, "utf8").trim().split("\n").length, 2);
  assert.deepEqual(readEvents(path), [first, second]);
});

test("keeps counting ids after the log is reopened", () => {
  const path = eventsPath(dir, "2026-12-24");
  openEventLog(path, fixedNow).append({ agent: "a", job: "j", state: "started", message: "one" });
  const again = openEventLog(path, fixedNow).append({ agent: "a", job: "j", state: "working", message: "two" });
  assert.equal(again.id, 2);
});

test("scrubs keys, emails and phone numbers", () => {
  const key = "sk-or-" + "a1b2c3d4e5f6g7h8i9";
  const cleaned = scrub(`token ${key} mail jo@example.com call +91 98765 43210`);
  assert.equal(cleaned, "token [key] mail [email] call [phone]");
  const log = openEventLog(eventsPath(dir, "2026-12-25"), fixedNow);
  const event = log.append({
    agent: "a",
    job: "j",
    state: "failed",
    message: "failed for jo@example.com",
    evidence: [{ kind: "commit", label: "fix", ref: "7f732b5a" }],
  });
  assert.equal(event.message, "failed for [email]");
  assert.equal(event.evidence[0]?.ref, "7f732b5a");
});

test("leaves dates in evidence paths alone", () => {
  assert.equal(scrub("runs/2026-12-23/drills/refund-ok.json"), "runs/2026-12-23/drills/refund-ok.json");
  assert.equal(scrub("call 9876543210 now"), "call [phone] now");
});

test("a claim with no evidence is unproven", () => {
  const log = openEventLog(eventsPath(dir, "2026-12-26"), fixedNow);
  assert.equal(isProven(log.append({ agent: "a", job: "j", state: "done", message: "safe" })), false);
  const proven = log.append({
    agent: "a",
    job: "j",
    state: "done",
    message: "safe",
    evidence: [{ kind: "test", label: "all pass", ref: "runs/x.log" }],
  });
  assert.equal(isProven(proven), true);
});

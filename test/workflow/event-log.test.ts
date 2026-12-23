import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { eventsPath, isProven, openEventLog, readEvents, runDir, scrub } from "../../src/workflow/event-log.ts";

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

function logWithTwoEvents(date: string): string {
  const path = eventsPath(dir, date);
  const log = openEventLog(path, fixedNow);
  log.append({ agent: "a", job: "j", state: "started", message: "one" });
  log.append({ agent: "a", job: "j", state: "working", message: "two" });
  return path;
}

test("readEvents drops an incomplete last line and keeps every complete event", () => {
  const path = logWithTwoEvents("2027-01-01");
  appendFileSync(path, '{"id":3,"at":"2026-12-23T16:0');
  assert.deepEqual(readEvents(path).map((e) => e.id), [1, 2]);
});

test("openEventLog repairs an incomplete last line and continues the ids", () => {
  const path = logWithTwoEvents("2027-01-02");
  appendFileSync(path, '{"id":3,"at":"2026-12-2');
  const next = openEventLog(path, fixedNow).append({ agent: "a", job: "j", state: "done", message: "three" });
  assert.equal(next.id, 3);
  assert.deepEqual(readEvents(path).map((e) => e.message), ["one", "two", "three"]);
  assert.equal(readFileSync(path, "utf8").split("\n").filter(Boolean).length, 3);
});

test("a log that is only an incomplete line starts again at id 1", () => {
  const path = eventsPath(dir, "2027-01-03");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '{"id":1,"at":"2026');
  assert.deepEqual(readEvents(path), []);
  assert.equal(openEventLog(path, fixedNow).append({ agent: "a", job: "j", state: "started", message: "one" }).id, 1);
  assert.deepEqual(readEvents(path).map((e) => e.id), [1]);
});

test("a broken line anywhere but the end is an error", () => {
  const path = logWithTwoEvents("2027-01-04");
  const [first, second] = readFileSync(path, "utf8").split("\n");
  writeFileSync(path, `${first}\n{broken\n${second}\n`);
  assert.throws(() => readEvents(path), /line 2/);
  assert.throws(() => openEventLog(path, fixedNow), /line 2/);
});

test("a broken last line that ended with a newline is an error, not a partial write", () => {
  const path = logWithTwoEvents("2027-01-05");
  appendFileSync(path, "{broken\n");
  assert.throws(() => readEvents(path), /line 3/);
  assert.throws(() => openEventLog(path, fixedNow), /line 3/);
});

test("keeps a complete last event that is missing its newline", () => {
  const path = logWithTwoEvents("2027-01-06");
  writeFileSync(path, readFileSync(path, "utf8").trimEnd());
  const next = openEventLog(path, fixedNow).append({ agent: "a", job: "j", state: "done", message: "three" });
  assert.equal(next.id, 3);
  assert.deepEqual(readEvents(path).map((e) => e.id), [1, 2, 3]);
});

test("urls, paths and commit shas in evidence refs survive", () => {
  const log = openEventLog(eventsPath(dir, "2027-01-07"), fixedNow);
  const refs = [
    "https://github.com/avirizzz/safe-to-merge/actions/runs/20412345678",
    "runs/2026-12-23/drills/refund-error.json",
    "1234567890123456789012345678901234567890",
    "7f732b5a9c0d41e8b6f3a2d1c0b9e8f7a6d5c4b3",
    "src/services/payments/razorpay.js:242",
  ];
  const event = log.append({
    agent: "a",
    job: "j",
    state: "done",
    message: "proof",
    evidence: refs.map((ref) => ({ kind: "pr", label: "ref", ref })),
  });
  assert.deepEqual(event.evidence.map((e) => e.ref), refs);
});

test("urls in a message survive but phone numbers in it still go", () => {
  const url = "https://github.com/avirizzz/safe-to-merge/actions/runs/20412345678";
  assert.equal(scrub(`see ${url} for details`), `see ${url} for details`);
  assert.equal(scrub("see runs/20412345678/log.txt"), "see runs/20412345678/log.txt");
  assert.equal(scrub("call 9876543210. Or +91 98765 43210, or 98765-43210"), "call [phone]. Or [phone], or [phone]");
  assert.equal(scrub("sha 1234567890123456789012345678901234567890"), "sha 1234567890123456789012345678901234567890");
});

test("scrubs gsk_ keys and SonarQube tokens", () => {
  const gsk = "gsk_" + "A1b2C3d4E5f6G7h8I9j0K1l2";
  const hex = "0123456789abcdef0123456789abcdef01234567";
  const tokens = ["sqp_" + hex, "squ_" + hex, "sqa_" + hex];
  assert.equal(scrub(`k ${gsk} t ${tokens.join(" ")}`), "k [key] t [key] [key] [key]");
  const event = openEventLog(eventsPath(dir, "2027-01-08"), fixedNow).append({
    agent: "a",
    job: "j",
    state: "done",
    message: "x",
    evidence: [{ kind: "sonar", label: `gate ${tokens[0]}`, ref: `https://sonarcloud.io/?token=${tokens[1]}` }],
  });
  assert.equal(event.evidence[0]?.label, "gate [key]");
  assert.equal(event.evidence[0]?.ref, "https://sonarcloud.io/?token=[key]");
});

test("scrubs keys and emails in the file field", () => {
  const event = openEventLog(eventsPath(dir, "2027-01-09"), fixedNow).append({
    agent: "a",
    job: "j",
    state: "working",
    message: "x",
    file: `src/jo@example.com/${"gsk_" + "A1b2C3d4E5f6G7h8I9j0K1l2"}.js`,
    line: 3,
  });
  assert.equal(event.file, "src/[email]/[key].js");
  assert.equal(event.line, 3);
});

test("a run date that is not YYYY-MM-DD is refused, so it cannot climb out of runs/", () => {
  for (const bad of ["../evil", "2026-12-23/../../x", "/etc", "2026-1-2", "", "2026-12-23\n"]) {
    assert.throws(() => eventsPath(dir, bad), /run date/, bad);
    assert.throws(() => runDir(dir, bad), /run date/, bad);
  }
  assert.equal(runDir("runs", "2026-12-23"), join("runs", "2026-12-23"));
  assert.equal(eventsPath("runs", "2026-12-23"), join("runs", "2026-12-23", "events.jsonl"));
});

test("a named run folder keeps its date and cannot climb out of runs/", () => {
  assert.equal(runDir("runs", "2026-12-23-refund-trial"), join("runs", "2026-12-23-refund-trial"));
  for (const bad of ["2026-12-23-", "2026-12-23-../x", "2026-12-23-A", "2026-12-23-a/b", "2026-12-23--"]) {
    assert.throws(() => runDir(dir, bad), /run date/, bad);
  }
});

test("emails are still scrubbed, and a long run of email characters stays fast", () => {
  assert.equal(scrub("mail jo.k+x@mail.example.co.in now"), "mail [email] now");
  const started = Date.now();
  scrub(`${"a.".repeat(20000)}@${"b-".repeat(20000)}`);
  assert.ok(Date.now() - started < 1000, "scrub took too long");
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

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { runMedic } from "../../src/agents/medic.ts";
import type { MedicJob } from "../../src/agents/medic.ts";
import { gitOk } from "../../src/agents/git.ts";
import { eventsPath, openEventLog, readEvents } from "../../src/workflow/event-log.ts";
import { BUG_TEST, FIXED, fakePublisher, fakeRunner, makeTarget, write } from "../helpers/fakes.ts";

const scratch = mkdtempSync(join(tmpdir(), "medic-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

let counter = 0;
async function setup() {
  counter += 1;
  const sourceDir = await makeTarget();
  const job: MedicJob = {
    job: "refund",
    branch: "fix/refused-refund",
    sourceDir,
    worktree: join(scratch, `wt-${counter}`),
    sourceFile: "src/pay.js",
    testPrompt: "write the test",
    fixPrompt: (files) => `fix it, test is ${files.join(",")}`,
    testCommitMessage: "test: show refused refund reported as success",
    fixCommitMessage: "fix: report refused refunds",
    prTitle: "fix: report refused refunds",
    prBody: () => "body",
  };
  const log = openEventLog(eventsPath(scratch, `2026-12-0${counter}`));
  return { job, log, publisher: fakePublisher() };
}

const addTest = (wt: string) => write(wt, "src/__tests__/refund.test.js", BUG_TEST);
const addPassingTest = (wt: string) => write(wt, "src/__tests__/refund.test.js", `const test = require("node:test");\ntest("fine", () => {});\n`);
const applyFix = (wt: string) => write(wt, "src/pay.js", FIXED);

test("writes the failing test first, then the fix, and opens the pull request", async () => {
  const { job, log, publisher } = await setup();
  const runner = fakeRunner([addTest, applyFix]);
  const outcome = await runMedic(job, { runner, log, publisher });
  assert.equal(outcome.status, "fixed");
  assert.deepEqual(outcome.testFiles, ["src/__tests__/refund.test.js"]);
  assert.deepEqual((await gitOk(job.worktree, ["log", "--format=%s", "-3"])).trim().split("\n"), ["fix: report refused refunds", "test: show refused refund reported as success", "chore: start"]);
  assert.equal((await gitOk(job.worktree, ["rev-parse", "HEAD"])).trim(), outcome.fixCommit);
  assert.deepEqual(publisher.calls, ["push fix/refused-refund", "open fix/refused-refund"]);
  assert.equal(outcome.pr?.number, 7);
  assert.equal(outcome.baselineTests, 1);
  assert.deepEqual(outcome.usage, { inputTokens: 200, outputTokens: 20, costUsd: 0.002 });
  assert.match(runner.requests[1]?.prompt ?? "", /test is src\/__tests__\/refund\.test\.js/);
  const events = readEvents(log.path);
  assert.ok(events.some((e) => /Tirion used 100 input and 10 output tokens/.test(e.message)));
  assert.deepEqual(events.at(-1)?.evidence.map((e) => e.kind), ["commit", "pr"]);
});

test("a run that ends incomplete is still judged by the code, and the test is accepted", async () => {
  const { job, log, publisher } = await setup();
  const runner = fakeRunner([{ incomplete: addTest }, applyFix]);
  const outcome = await runMedic(job, { runner, log, publisher });
  assert.equal(outcome.status, "fixed");
  assert.equal(runner.requests.length, 2);
});

test("an incomplete run that changed nothing is still rejected", async () => {
  const { job, log, publisher } = await setup();
  const outcome = await runMedic(job, { runner: fakeRunner([{ incomplete: () => undefined }, { incomplete: () => undefined }]), log, publisher });
  assert.equal(outcome.status, "needs_human");
  assert.match(outcome.reason ?? "", /changed nothing/);
});

test("a test step that touches the source is rejected twice, then needs a human", async () => {
  const { job, log, publisher } = await setup();
  const both = (wt: string) => (addTest(wt), applyFix(wt));
  const outcome = await runMedic(job, { runner: fakeRunner([both, both]), log, publisher });
  assert.equal(outcome.status, "needs_human");
  assert.match(outcome.reason ?? "", /may only add test files, but touched src\/pay\.js/);
  assert.equal(outcome.testCommit, undefined);
  assert.deepEqual(publisher.calls, []);
  assert.equal((await gitOk(job.worktree, ["status", "--porcelain"])).trim(), "");
});

test("a test that passes on the bug is rejected", async () => {
  const { job, log, publisher } = await setup();
  const outcome = await runMedic(job, { runner: fakeRunner([addPassingTest, addPassingTest]), log, publisher });
  assert.equal(outcome.status, "needs_human");
  assert.match(outcome.reason ?? "", /does not show the bug/);
});

test("a fix that edits a test is rejected, and the second try can succeed", async () => {
  const { job, log, publisher } = await setup();
  const weaken = (wt: string) => (applyFix(wt), write(wt, "src/__tests__/refund.test.js", `const test = require("node:test");\ntest("x", () => {});\n`));
  const runner = fakeRunner([addTest, weaken, applyFix]);
  const outcome = await runMedic(job, { runner, log, publisher });
  assert.equal(outcome.status, "fixed");
  assert.equal(runner.requests.length, 3);
  assert.deepEqual(outcome.usage.inputTokens, 300);
});

test("a fix that leaves the new test failing is rejected twice", async () => {
  const { job, log, publisher } = await setup();
  const nothingUseful = (wt: string) => write(wt, "src/pay.js", `${FIXED}// still wrong\n`.replace('"FAILED"', '"SUCCESS"'));
  const outcome = await runMedic(job, { runner: fakeRunner([addTest, nothingUseful, nothingUseful]), log, publisher });
  assert.equal(outcome.status, "needs_human");
  assert.match(outcome.reason ?? "", /still fails/);
  assert.ok(outcome.testCommit);
  assert.equal(outcome.fixCommit, undefined);
});

test("a Tirion run that does not finish counts as a failed try", async () => {
  const { job, log, publisher } = await setup();
  const outcome = await runMedic(job, { runner: fakeRunner(["fail", "fail"]), log, publisher });
  assert.equal(outcome.status, "needs_human");
  assert.match(outcome.reason ?? "", /Tirion did not finish \(timed out\)/);
});

test("target tests that fail before any change stop the job", async () => {
  const { job, log, publisher } = await setup();
  write(job.sourceDir, "src/__tests__/broken.test.js", `const test = require("node:test");\ntest("broken", () => { throw new Error("x"); });\n`);
  await gitOk(job.sourceDir, ["add", "--", "src/__tests__/broken.test.js"]);
  await gitOk(job.sourceDir, ["commit", "--quiet", "-m", "test: broken"]);
  const runner = fakeRunner([]);
  const outcome = await runMedic(job, { runner, log, publisher });
  assert.equal(outcome.status, "needs_human");
  assert.match(outcome.reason ?? "", /do not pass before any change/);
  assert.equal(runner.requests.length, 0);
});

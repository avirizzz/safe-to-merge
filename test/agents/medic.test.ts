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
  const log = openEventLog(eventsPath(scratch, `2026-12-${String(counter).padStart(2, "0")}`));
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

test("without a required test it makes one fix commit, and rejects a fix that touches another file", async () => {
  const { job, log, publisher } = await setup();
  const oneCommit = { ...job, requireTest: false };
  const runner = fakeRunner([applyFix]);
  const outcome = await runMedic(oneCommit, { runner, log, publisher });
  assert.equal(outcome.status, "fixed");
  assert.equal(outcome.testCommit, undefined);
  assert.equal(runner.requests.length, 1);
  assert.deepEqual((await gitOk(oneCommit.worktree, ["log", "--format=%s", "-2"])).trim().split("\n"), ["fix: report refused refunds", "chore: start"]);

  const second = await setup();
  const wide = (wt: string) => (applyFix(wt), write(wt, "src/extra.js", "x\n"));
  const rejected = await runMedic({ ...second.job, requireTest: false }, { runner: fakeRunner([wide, wide]), log: second.log, publisher: second.publisher });
  assert.equal(rejected.status, "needs_human");
  assert.match(rejected.reason ?? "", /may only change src\/pay\.js, but touched src\/extra\.js/);
});

test("an unusable Tirion run is flagged as a model failure, a bad fix is not", async () => {
  const { job, log, publisher } = await setup();
  assert.equal((await runMedic(job, { runner: fakeRunner(["fail", "fail"]), log, publisher })).modelFailed, true);
  const other = await setup();
  const outcome = await runMedic(other.job, { runner: fakeRunner([addPassingTest, addPassingTest]), log: other.log, publisher: other.publisher });
  assert.equal(outcome.modelFailed, false);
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

test("does not rerun Tirion or publish when a saved candidate is no longer clean", async () => {
  const { job, log, publisher } = await setup();
  const runner = fakeRunner([applyFix]);
  const staged = { ...job, requireTest: false, checkpoint: join(scratch, "medic.json") };
  await assert.rejects(runMedic(staged, { runner, log, publisher: { ...publisher, push: async () => { throw new Error("interrupted"); } } }), /interrupted/);
  write(job.worktree, job.sourceFile, `${FIXED}\n// Changed after the checkpoint.\n`);
  const result = await runMedic(staged, { runner, log, publisher });
  assert.equal(result.status, "needs_human");
  assert.match(result.reason ?? "", /Saved Medic commit could not be verified/);
  assert.deepEqual(publisher.calls, []);
  assert.equal(runner.requests.length, 1);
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

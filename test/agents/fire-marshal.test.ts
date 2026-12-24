import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { runFireMarshal } from "../../src/agents/fire-marshal.ts";
import type { MarshalJob } from "../../src/agents/fire-marshal.ts";
import { gitOk } from "../../src/agents/git.ts";
import { runMedic } from "../../src/agents/medic.ts";
import type { GroupedFinding } from "../../src/drills/checks.ts";
import { eventsPath, openEventLog, readEvents } from "../../src/workflow/event-log.ts";
import { BUG_TEST, FIXED, fakePublisher, fakeRunner, makeTarget, write } from "../helpers/fakes.ts";

const scratch = mkdtempSync(join(tmpdir(), "marshal-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const before: GroupedFinding[] = [
  { check: "invented_refund", conditions: ["error", "dead"], title: "t", detail: "d" },
  { check: "time_limit", conditions: ["hang"], title: "t", detail: "d" },
];
const clean: GroupedFinding[] = [{ check: "time_limit", conditions: ["hang"], title: "t", detail: "d" }];

let counter = 0;
// Real Medic, fake model.
async function fixedClone(gate?: Parameters<typeof fakePublisher>[0]) {
  counter += 1;
  const sourceDir = await makeTarget();
  const log = openEventLog(eventsPath(scratch, `2026-11-02-marshal-${counter}`));
  const publisher = fakePublisher(gate);
  const runner = fakeRunner([(wt) => write(wt, "src/__tests__/refund.test.js", BUG_TEST), (wt) => write(wt, "src/pay.js", FIXED)]);
  const medic = await runMedic(
    { job: "refund", branch: "fix/refused-refund", sourceDir, worktree: join(scratch, `wt-${counter}`), sourceFile: "src/pay.js", testPrompt: "t", fixPrompt: () => "f", testCommitMessage: "test: show it", fixCommitMessage: "fix: repair it", prTitle: "x", prBody: () => "y" },
    { runner, log, publisher },
  );
  const job: MarshalJob = {
    job: "refund", worktree: medic.worktree, baseSha: medic.baseSha, sourceFile: "src/pay.js", baselineTests: medic.baselineTests, prNumber: 7,
    jobChecks: ["invented_refund", "issued_refund_made_up_id"], conditions: ["error", "dead", "hang"], before,
  };
  publisher.calls.length = 0;
  return { job, log, publisher, wt: medic.worktree };
}

test("passes a proven fix, comments on the pull request and logs evidence", async () => {
  const { job, log, publisher } = await fixedClone();
  const verdict = await runFireMarshal(job, { log, publisher, redrill: async () => clean });
  assert.deepEqual(verdict.rejected, []);
  assert.equal(verdict.pass, true);
  assert.equal(verdict.tests.tests, 2);
  assert.deepEqual(publisher.calls.map((c) => c.split(" ")[0]), ["gate", "comment"]);
  const last = readEvents(log.path).at(-1);
  assert.equal(last?.state, "done");
  assert.ok((last?.evidence.length ?? 0) > 0);
});

test("rejects a fix when the bug still shows under a condition, and closes the pull request", async () => {
  const { job, log, publisher } = await fixedClone();
  const still: GroupedFinding[] = [{ check: "invented_refund", conditions: ["dead"], title: "t", detail: "d" }, ...clean];
  const verdict = await runFireMarshal(job, { log, publisher, redrill: async () => still });
  assert.equal(verdict.pass, false);
  assert.match(verdict.rejected.join(), /still shows under: invented_refund:dead/);
  assert.deepEqual(publisher.calls, ["close 7"]);
});

test("rejects a new finding that was not there before", async () => {
  const { job, log, publisher } = await fixedClone();
  const fresh: GroupedFinding[] = [...clean, { check: "time_limit", conditions: ["error"], title: "t", detail: "d" }];
  const verdict = await runFireMarshal(job, { log, publisher, redrill: async () => fresh });
  assert.match(verdict.rejected.join(), /new findings appeared: time_limit:error/);
});

test("rejects when the quality gate fails, even though everything else passed", async () => {
  const { job, log, publisher } = await fixedClone({ status: "ERROR", detail: "Security Rating on New Code is C" });
  const verdict = await runFireMarshal(job, { log, publisher, redrill: async () => clean });
  assert.equal(verdict.pass, false);
  assert.match(verdict.rejected.join(), /quality gate did not pass: Security Rating/);
  assert.deepEqual(publisher.calls.map((c) => c.split(" ")[0]), ["gate", "close"]);
});

test("does not wait for the gate when a local check already failed", async () => {
  const { job, log, publisher, wt } = await fixedClone();
  await gitOk(wt, ["rm", "--quiet", "--", "src/__tests__/existing.test.js"]);
  await gitOk(wt, ["commit", "--quiet", "-m", "test: remove one"]);
  const verdict = await runFireMarshal(job, { log, publisher, redrill: async () => clean });
  assert.equal(verdict.pass, false);
  const text = verdict.rejected.join("; ");
  assert.match(text, /a test file was deleted: src\/__tests__\/existing\.test\.js/);
  assert.match(text, /expected a test commit then a fix commit, found 3 commits/);
  assert.deepEqual(publisher.calls, ["close 7"]);
});

test("a one-commit job passes with a single fix commit and no drills, and fails if a test was added", async () => {
  const make = async (script: Array<(wt: string) => void>) => {
    counter += 1;
    const sourceDir = await makeTarget();
    const log = openEventLog(eventsPath(scratch, `2026-10-02-marshal-${counter}`));
    const publisher = fakePublisher();
    const medic = await runMedic(
      { job: "sonar-1", branch: "fix/sonar-1", sourceDir, worktree: join(scratch, `wt-${counter}`), sourceFile: "src/pay.js", requireTest: false, testPrompt: "", fixPrompt: () => "f", testCommitMessage: "", fixCommitMessage: "fix: repair it", prTitle: "x", prBody: () => "y" },
      { runner: fakeRunner(script), log, publisher },
    );
    publisher.calls.length = 0;
    return { medic, log, publisher, job: { job: "sonar-1", worktree: medic.worktree, baseSha: medic.baseSha, sourceFile: "src/pay.js", baselineTests: medic.baselineTests, prNumber: 7, requireTest: false } satisfies MarshalJob };
  };
  const good = await make([(wt) => write(wt, "src/pay.js", FIXED)]);
  const verdict = await runFireMarshal(good.job, { log: good.log, publisher: good.publisher, redrill: async () => { throw new Error("no drills expected"); } });
  assert.deepEqual(verdict.rejected, []);
  assert.equal(verdict.pass, true);

  const bad = await make([(wt) => write(wt, "src/pay.js", FIXED)]);
  write(bad.medic.worktree, "src/__tests__/sneaky.test.js", BUG_TEST);
  await gitOk(bad.medic.worktree, ["add", "--", "src/__tests__/sneaky.test.js"]);
  await gitOk(bad.medic.worktree, ["commit", "--quiet", "-m", "test: sneak"]);
  const rejected = await runFireMarshal(bad.job, { log: bad.log, publisher: bad.publisher, redrill: async () => [] });
  assert.equal(rejected.pass, false);
  assert.match(rejected.rejected.join("; "), /expected one fix commit, found 2 commits/);
  assert.match(rejected.rejected.join("; "), /may not touch tests/);
});

test("does not approve a green candidate when the independent behavior check cannot run", async () => {
  const { job, log, publisher } = await fixedClone();
  const verdict = await runFireMarshal(job, {
    log, publisher, redrill: async () => clean,
    verifyBehavior: async () => { throw new Error("checker unavailable"); },
  });
  assert.equal(verdict.gate?.status, "OK");
  assert.equal(verdict.pass, false);
  assert.deepEqual(verdict.rejected, ["Independent behavior check did not complete"]);
  assert.deepEqual(publisher.calls.map((call) => call.split(" ")[0]), ["gate", "close"]);
});

test("cannot approve a required behavior contract without a verifier", async () => {
  const { job, log, publisher } = await fixedClone();
  const verdict = await runFireMarshal(job, { log, publisher, redrill: async () => clean, behaviorId: "required" });
  assert.equal(verdict.pass, false);
  assert.equal(verdict.gate?.status, "OK");
  assert.equal(verdict.behavior?.status, "unavailable");
  assert.deepEqual(publisher.calls.map((call) => call.split(" ")[0]), ["gate", "close"]);
});

test("rejects a clone with uncommitted changes", async () => {
  const { job, log, publisher, wt } = await fixedClone();
  write(wt, "src/pay.js", `${FIXED}// extra\n`);
  const verdict = await runFireMarshal(job, { log, publisher, redrill: async () => clean });
  assert.match(verdict.rejected.join(), /not committed/);
});

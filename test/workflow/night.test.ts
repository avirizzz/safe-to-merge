import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { runNight } from "../../src/workflow/night.ts";
import type { NightDeps, QueueItem, ShiftState } from "../../src/workflow/night.ts";
import type { ItemResult } from "../../src/workflow/results.ts";

const scratch = mkdtempSync(join(tmpdir(), "night-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const item = (id: string, kind: QueueItem["kind"]): QueueItem => ({ id, kind, data: {} });
const ok = (cost = 0.005, extra: Partial<ItemResult> = {}): ItemResult => ({ status: "done", message: "ok", costUsd: cost, inputTokens: 100, outputTokens: 10, modelFailed: false, ...extra });

let counter = 0;
function setup(queue: QueueItem[], run: (item: QueueItem, started: string[]) => Promise<ItemResult>, extra: Partial<NightDeps> = {}, budgetUsd = 1) {
  counter += 1;
  const options = { run: `2026-12-23-t${counter}`, hours: 6, budgetUsd, runsDir: join(scratch, "runs"), stateDir: join(scratch, "state"), heartbeatMs: 5 };
  const started: string[] = [];
  const events: string[] = [];
  const deps: NightDeps = {
    buildQueue: async () => queue,
    pullTarget: async () => void events.push("pull"),
    runItem: async (i) => (events.push(`run ${i.id}`), started.push(i.id), run(i, started)),
    ...extra,
  };
  return { options, deps, started, events, logFile: join(options.runsDir, options.run, "shift.log") };
}

test("fix jobs and update checks take turns, and the target is pulled before each job", async () => {
  const t = setup([item("f1", "fix"), item("f2", "fix"), item("u1", "update"), item("u2", "update"), item("u3", "update")], async () => ok());
  const state = await runNight(t.options, t.deps);
  assert.deepEqual(t.started, ["f1", "u1", "f2", "u2", "u3"]);
  assert.deepEqual(t.events.filter((e) => e === "pull").length, 5);
  assert.equal(t.events[0], "pull");
  assert.equal(state.ended, "every job is finished");
  assert.ok(Math.abs(state.spentUsd - 0.025) < 1e-9);
});

test("every log line has a timestamp, there is a heartbeat, and each job logs its tokens and cost", async () => {
  const t = setup([item("f1", "fix")], async () => (await new Promise((done) => setTimeout(done, 40)), ok(0.00624)));
  await runNight(t.options, t.deps);
  const lines = readFileSync(t.logFile, "utf8").trim().split("\n");
  assert.ok(lines.every((l) => /^\d{4}-\d\d-\d\dT[\d:.]+Z /.test(l)));
  assert.ok(lines.some((l) => l.includes("heartbeat:")));
  assert.ok(lines.some((l) => l.includes("100 input and 10 output tokens, $0.006240")));
});

test("model jobs stop at the budget, and the code-only checks carry on", async () => {
  const t = setup([item("f1", "fix"), item("f2", "fix"), item("f3", "fix"), item("u1", "update"), item("u2", "update"), item("u3", "update")], async (i) => ok(i.kind === "fix" ? 0.6 : 0), {}, 1);
  const state = await runNight(t.options, t.deps);
  assert.deepEqual(t.started, ["f1", "u1", "f2", "u2", "u3"]);
  assert.match(state.ended ?? "", /budget spent/);
  assert.equal(state.jobs["f3"]?.result, undefined);
});

test("three model failures in a row switch to code-only work, and a good run resets the count", async () => {
  const bad = ok(0, { status: "needs_human", modelFailed: true });
  const t = setup([item("f1", "fix"), item("f2", "fix"), item("f3", "fix"), item("f4", "fix"), item("u1", "update"), item("u2", "update"), item("u3", "update"), item("u4", "update")], async () => bad);
  const state = await runNight(t.options, t.deps);
  assert.deepEqual(t.started.filter((id) => id.startsWith("f")), ["f1", "f2", "f3"]);
  assert.equal(t.started.filter((id) => id.startsWith("u")).length, 4);
  assert.match(state.ended ?? "", /3 model failures in a row/);

  const mixed = setup([item("a", "fix"), item("b", "fix"), item("c", "fix"), item("d", "fix")], async (i) => (i.id === "c" ? ok() : bad));
  assert.equal((await runNight(mixed.options, mixed.deps)).ended, "every job is finished");
});

test("a job that throws is tried again once, then needs a human", async () => {
  const t = setup([item("f1", "fix"), item("u1", "update")], async (i) => {
    if (i.id === "f1") throw new Error("push failed for jo@example.com");
    return ok();
  });
  const state = await runNight(t.options, t.deps);
  assert.equal(t.started.filter((id) => id === "f1").length, 2);
  assert.equal(state.jobs["f1"]?.attempts, 2);
  assert.equal(state.jobs["f1"]?.result?.status, "needs_human");
  assert.match(state.jobs["f1"]?.result?.message ?? "", /failed twice: push failed for \[email\]/);
  assert.equal(state.jobs["u1"]?.result?.status, "done");
});

test("the same command resumes the same run: same deadline, same queue, nothing finished runs again", async () => {
  let clock = Date.parse("2026-12-23T00:00:00Z");
  const tick = async () => ok((clock += 600_000, 0.001));
  const first = setup([item("f1", "fix"), item("u1", "update"), item("u2", "update"), item("u3", "update")], tick, { now: () => clock });
  // The process is cut off right after its second job is saved, as a kill would do.
  let finishedJobs = 0;
  await assert.rejects(runNight(first.options, { ...first.deps, afterJob: () => { if ((finishedJobs += 1) === 2) throw new Error("killed"); } }), /killed/);
  const saved = JSON.parse(readFileSync(join(first.options.stateDir, first.options.run, "shift.json"), "utf8")) as ShiftState;
  assert.deepEqual(first.started, ["f1", "u1"]);

  clock += 60_000;
  let rebuilt = false;
  const second = await runNight({ ...first.options, hours: 99 }, { ...first.deps, now: () => clock, buildQueue: async () => ((rebuilt = true), []) });
  assert.equal(rebuilt, false);
  assert.equal(second.deadline, saved.deadline);
  assert.equal(second.queue?.length, 4);
  assert.deepEqual(first.started, ["f1", "u1", "u2", "u3"]);
  assert.equal(Object.values(second.jobs).filter((j) => j.result !== undefined).length, 4);
  assert.match(readFileSync(first.logFile, "utf8"), /resumed run/);
});

test("no job starts after the deadline", async () => {
  let clock = Date.parse("2026-12-23T00:00:00Z");
  const t = setup([item("u1", "update"), item("u2", "update"), item("u3", "update")], async () => ((clock += 3 * 3_600_000), ok()), { now: () => clock });
  const state = await runNight(t.options, t.deps);
  assert.deepEqual(t.started, ["u1", "u2"]);
  assert.equal(state.ended, "the deadline passed");
  assert.ok(existsSync(join(t.options.stateDir, t.options.run, "shift.json")));
});

test("the completion marker is written only after finalization", async () => {
  let calls = 0;
  const t = setup([item("u1", "update"), item("u2", "update")], async () => ok(), { afterJob: () => void (calls += 1) });
  const state = await runNight(t.options, { ...t.deps, afterShift: async (state) => {
    assert.equal(calls, 2);
    assert.equal(state.ended, "every job is finished");
    assert.doesNotMatch(readFileSync(t.logFile, "utf8"), /shift ends:/);
    state.spentUsd += 0.01;
  } });
  assert.equal(state.spentUsd, 0.02);
  assert.match(readFileSync(t.logFile, "utf8"), /shift ends: every job is finished\. 2 jobs finished, spent \$0\.020000/);
});

test("an interruption during finalization does not unlock the brief and can resume", async () => {
  const t = setup([item("u1", "update")], async () => ok());
  await assert.rejects(runNight(t.options, { ...t.deps, afterShift: () => { throw new Error("interrupted"); } }), /interrupted/);
  assert.doesNotMatch(readFileSync(t.logFile, "utf8"), /shift ends:/);
  await runNight(t.options, t.deps);
  assert.deepEqual(t.started, ["u1"]);
  assert.match(readFileSync(t.logFile, "utf8"), /shift ends: every job is finished/);
});

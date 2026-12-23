import assert from "node:assert/strict";
import { test } from "node:test";
import { machineSample, snapshot } from "../../src/dashboard/recording.ts";
import { readEvents } from "../../src/workflow/event-log.ts";

const run = "2026-12-23-trial2";
const events = readEvents(`runs/${run}/events.jsonl`);

test("saved trial shows three findings, but only the two that were rerun after the fix as resolved", () => {
  const view = snapshot(run, "recording", events, "", "", Date.now());
  assert.deepEqual(view.counts, { jobs: 1, bugs: 3, fixes: 1, rejected: 0, parked: 0 });
  assert.equal(view.cost, 0.005252);
  assert.equal(view.remaining, null);
  assert.equal(view.clock, Date.parse(events.at(-1)?.at ?? ""));
  assert.equal(view.machine, null);
  assert.deepEqual(view.findings.map((f) => f.after.length > 0), [true, true, false]);
  assert.ok(view.findings[0]?.after.some((p) => p.kind === "sonar"));
  assert.ok(view.findings[0]?.after.some((p) => p.kind === "pr"));
});

test("proofless and unrelated claims are not proven or matched to the refund merge", () => {
  const finding = events.find((e) => e.agent === "arsonist" && e.state === "failed");
  assert.ok(finding);
  const view = snapshot(run, "recording", [...events, { ...finding, job: "new", evidence: [] }], "", "");
  assert.equal(view.counts.bugs, 3);
  assert.equal(view.findings.at(-1)?.proven, false);
  assert.deepEqual(view.findings.at(-1)?.after, []);
});

test("live uses the saved deadline, restart, quiet agent rule and final job outcomes", () => {
  const log = [
    `2026-12-23T09:00:00.000Z started run ${run}: 6 hours, deadline 2026-12-23T15:00:00.000Z, budget $2, spent so far $0.000000`,
    `2026-12-23T10:00:00.000Z resumed run ${run}: 6 hours, deadline 2026-12-23T15:00:00.000Z, budget $2, spent so far $0.005252`,
    "2026-12-23T10:01:00.000Z job refund done in 1s, 10 input and 10 output tokens, $0.005252, total $0.005252: done",
    "2026-12-23T10:02:00.000Z job update-a needs a human after two failures",
  ].join("\n");
  const view = snapshot(run, "live", events, log, "", Date.parse("2026-12-23T10:10:00.000Z"));
  assert.equal(view.remaining, 290 * 60_000);
  assert.equal(view.elapsed, 70 * 60_000);
  assert.deepEqual(view.restarts, ["2026-12-23T10:00:00.000Z"]);
  assert.ok(view.agents.some((a) => a.state === "quiet"));
  assert.ok(view.agents.every((a) => a.state === (a.event === undefined ? "not seen" : "quiet")));
  assert.equal(view.counts.jobs, 2);
  assert.equal(view.counts.parked, 1);
  assert.equal(view.health, "No recent heartbeat");
  const ended = snapshot(run, "live", events, `${log}\n2026-12-23T10:11:00.000Z shift ends: every job is finished`, "", Date.parse("2026-12-23T10:30:00.000Z"));
  assert.equal(ended.remaining, 0);
  assert.equal(ended.elapsed, 71 * 60_000);
});

test("current attempt, active agent and host monitoring follow fresh shift evidence", () => {
  const now = Date.parse("2026-12-23T09:05:00.000Z");
  const log = [
    `2026-12-23T09:00:00.000Z started run ${run}: 6 hours, deadline 2026-12-23T15:00:00.000Z, budget $2, spent so far $0.000000`,
    "2026-12-23T09:00:01.000Z queue built: 2 fix jobs, 10 update checks",
    "2026-12-23T09:04:45.000Z job refund (fix) starts, attempt 2",
    "2026-12-23T09:04:59.000Z heartbeat: 0 of 12 jobs finished",
  ].join("\n");
  const recent = [
    { id: 1, at: "2026-12-23T09:04:30.000Z", agent: "medic", state: "working" as const, job: "refund", message: "Earlier attempt", evidence: [] },
    { id: 2, at: "2026-12-23T09:04:51.000Z", agent: "arsonist", state: "working" as const, job: "refunds", message: "Checking refund responses", evidence: [] },
  ];
  const guard = "2026-12-23T09:04:50.000Z disk_free_gb=18.1";
  const active = snapshot(run, "live", recent, log, guard, now);
  assert.deepEqual(active.shift.current, { id: "refund", kind: "fix", attempt: 2, at: "2026-12-23T09:04:45.000Z" });
  assert.equal(active.shift.total, 12);
  assert.equal(active.counts.jobs, 0);
  assert.deepEqual(active.agents.filter((a) => a.active).map((a) => a.name), ["arsonist"]);
  assert.equal(active.guardActive, true);
  assert.equal(snapshot(run, "recording", recent, log, guard, now).clock, Date.parse("2026-12-23T09:04:59.000Z"));
  assert.equal(snapshot(run, "recording", recent, log.split("\n").slice(0, -1).join("\n"), guard, now).clock, Date.parse(recent[1]?.at ?? ""));
  const quiet = snapshot(run, "live", recent, log, guard, now + 5 * 60_000);
  assert.ok(quiet.agents.every((a) => !a.active));
  assert.equal(quiet.guardActive, false);
  const failed = snapshot(run, "live", recent, `${log}\n2026-12-23T09:05:00.000Z job refund failed (attempt 2 of 2): test failure`, guard, now);
  assert.equal(failed.shift.current, undefined);
  const ended = snapshot(run, "live", recent, `${log}\n2026-12-23T09:05:00.000Z shift ends: every job is finished`, guard, now);
  assert.equal(ended.shift.current, undefined);
  assert.equal(ended.guardActive, false);
});

test("machine data is taken from the Guard, with missing metrics left unknown", () => {
  const at = "2026-12-23T09:00:00.000Z";
  const legacy = `${at} disk_free_gb=18.1 memory_free_percent=unknown battery_percent=98 on_battery=false\n`;
  assert.deepEqual(machineSample(legacy), { at, disk: 18.1, memory: null, load: null, battery: 98, power: "AC power" });
  assert.equal(machineSample(legacy.replace("battery_percent", "load_1m=1.20 battery_percent"))?.load, 1.2);
});

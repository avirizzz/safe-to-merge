import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { latestRun, readRun, survey } from "../../src/dashboard/runs.ts";
import { dashboardHtml } from "../../src/dashboard/view.ts";

const stamp = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
const HOUR = 3_600_000;

function workspace(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "dashboard-runs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (run: string, file: string, content: string) => {
    mkdirSync(join(root, run), { recursive: true });
    writeFileSync(join(root, run, file), content);
  };
  return { root, write };
}

const event = (at: string) => `${JSON.stringify({ id: 1, at, agent: "arsonist", job: "refunds", state: "done", message: "Checked", evidence: [] })}\n`;
const started = (run: string, at: string) => `${at} started run ${run}: 6 hours, deadline ${new Date(Date.parse(at) + 6 * HOUR).toISOString()}, budget $2, spent so far $0.000000\n`;

test("follows the running shift, then keeps it as the last run with its state and time", (t) => {
  const { root, write } = workspace(t);
  assert.equal(latestRun(root), undefined);
  assert.match(dashboardHtml(readRun(root, latestRun(root))), /No run yet/);

  write("2026-01-01-old", "events.jsonl", event(stamp(48 * HOUR)));
  assert.equal(latestRun(root), "2026-01-01-old");

  const shift = "2026-01-02-shift";
  write(shift, "shift.log", started(shift, stamp(60_000)));
  // A job that finished a moment ago is newer, but the shift that is still running wins.
  write("2026-01-03-trial", "events.jsonl", event(stamp(1000)));
  write("2026-01-03-trial", "summary.json", JSON.stringify({ runId: "2026-01-03-trial" }));
  write("notes", "events.jsonl", event(stamp(0)));
  assert.equal(latestRun(root), shift);

  const running = dashboardHtml(readRun(root, shift));
  assert.match(running, /<h1>Live run<\/h1>/);
  assert.match(running, /data-until=/);
  assert.match(running, /Morning brief · locked/);
  assert.doesNotMatch(running, /technical-report\.pdf/);

  appendFileSync(join(root, shift, "shift.log"), `${stamp(0)} shift ends: every job is finished\n`);
  const done = dashboardHtml(readRun(root, latestRun(root)));
  assert.match(done, /<h1>No run is live<\/h1>/);
  assert.match(done, /Run finished/);
  assert.match(done, /Open Morning brief/);
  assert.doesNotMatch(done, /data-(?:until|since)=|Good morning/);
  const brief = dashboardHtml(readRun(root, survey(root).finished), "off", { page: "brief", live: false, brief: true });
  assert.match(brief, /<h1>Morning brief<\/h1>/);
  assert.match(brief, /technical-report\.pdf/);
});

test("the brief keeps showing the last finished run while a newer one is live", (t) => {
  const { root, write } = workspace(t);
  write("2026-01-01-done", "events.jsonl", event(stamp(48 * HOUR)));
  write("2026-01-01-done", "summary.json", JSON.stringify({ runId: "2026-01-01-done" }));
  write("2026-01-02-shift", "shift.log", started("2026-01-02-shift", stamp(60_000)));
  assert.deepEqual(survey(root), { current: "2026-01-02-shift", running: true, finished: "2026-01-01-done" });
});

test("a run that died unfinished shows when it was last seen and never unlocks the brief", (t) => {
  const { root, write } = workspace(t);
  const shift = "2026-01-02-shift";
  write(shift, "shift.log", started(shift, stamp(48 * HOUR)));
  const view = readRun(root, latestRun(root));
  assert.equal(view.run, shift);
  assert.equal(view.ticking, false);
  const html = dashboardHtml(view);
  assert.match(html, /No recent heartbeat/);
  assert.match(html, /Last seen/);
  assert.match(html, /no completion record/);
  assert.doesNotMatch(html, /technical-report\.pdf/);
});

test("a damaged log is still the run that gets picked, so its error is shown", (t) => {
  const { root, write } = workspace(t);
  write("2026-01-01-good", "events.jsonl", event(stamp(48 * HOUR)));
  write("2026-01-02-bad", "events.jsonl", `not json\n${event(stamp(HOUR))}`);
  assert.equal(latestRun(root), "2026-01-02-bad");
  assert.throws(() => readRun(root, "2026-01-02-bad"), /line 1 is not valid JSON/);
});

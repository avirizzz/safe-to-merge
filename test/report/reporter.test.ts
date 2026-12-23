import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { AskModel } from "../../src/agents/omega-agents.ts";
import { writeReport } from "../../src/report/report.ts";
import { createReporterHook } from "../../src/report/reporter.ts";
import { loadSummary } from "../../src/report/summary.ts";
import { eventsPath, openEventLog, readEvents } from "../../src/workflow/event-log.ts";
import type { ShiftState } from "../../src/workflow/night.ts";
import { saveResult } from "../../src/workflow/results.ts";
import type { SavedResult } from "../../src/workflow/results.ts";

const scratch = mkdtempSync(join(tmpdir(), "reporter-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const none = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
const fixResult = (id: string): SavedResult => ({ id, kind: "fix", title: `Fix ${id}`, status: "done", message: "fixed and merged", usage: { inputTokens: 100, outputTokens: 10, costUsd: 0.001 }, finishedAt: "t", fix: { sourceFile: "src/a.js", merged: true } });
const update: SavedResult = { id: "update-zod", kind: "update", title: "Update zod", status: "done", message: "tests pass, behaviour not checked", usage: none, finishedAt: "t", update: { lib: "zod", installed: "1.0.0", latest: "2.0.0", verdict: "unchecked", summary: "tests pass, behaviour not checked", differences: [], releasesChecked: ["2.0.0"] } };
const shift = (run: string, over: Partial<ShiftState> = {}): ShiftState => ({ run, startedAt: "2026-12-24T00:00:00Z", deadline: "2026-12-24T06:00:00Z", hours: 6, budgetUsd: 1, spentUsd: 0, modelFailuresInRow: 0, queue: [], jobs: {}, ...over });
const usage = { inputTokens: 200, outputTokens: 40, costUsd: 0.0006 };

test("the Reporter writes from saved results only, is asked once per new fix, and its cost is kept", async () => {
  const run = "2026-12-24-rep";
  const inputs: string[] = [];
  const ask: AskModel = async (agent, input) => (inputs.push(`${agent.name} ${input}`), { text: "One fix was merged. **Nothing** needs you.", usage });
  const log = openEventLog(eventsPath(scratch, run));
  const hook = createReporterHook({ ask, runsDir: scratch, log });
  const state = shift(run);

  await hook(state);
  assert.equal(inputs.length, 0, "nothing saved yet, so nothing to summarise");
  saveResult(scratch, run, fixResult("sonar-a"));
  saveResult(scratch, run, update);
  await hook(state);
  assert.equal(inputs.length, 1);
  assert.match(inputs[0] ?? "", /^Reporter .*sonar-a/);
  assert.equal(loadSummary(scratch, run)?.text, "One fix was merged. Nothing needs you.");
  assert.ok(Math.abs(state.spentUsd - 0.0006) < 1e-9, "the cost counts against the shift budget");

  await hook(state);
  assert.equal(inputs.length, 1, "no new fix, no new call");
  saveResult(scratch, run, fixResult("sonar-b"));
  await hook(state);
  assert.equal(inputs.length, 2);
  assert.ok(Math.abs((loadSummary(scratch, run)?.usage.costUsd ?? 0) - 0.0012) < 1e-9);
  assert.match(readEvents(log.path).at(-1)?.message ?? "", /200 input and 40 output tokens, \$0\.000600/);

  const file = writeReport(scratch, state);
  const html = readFileSync(file, "utf8");
  assert.match(html, /<h2>Summary<\/h2>\s*<p>One fix was merged\. Nothing needs you\.<\/p>/);
  assert.match(html, /2 Reporter call\(s\)/);
});

test("when the model fails the report is still built, and a spent budget stops the Reporter", async () => {
  const run = "2026-12-24-repfail";
  saveResult(scratch, run, fixResult("sonar-a"));
  let calls = 0;
  const log = openEventLog(eventsPath(scratch, run));
  const hook = createReporterHook({ ask: async () => (calls += 1, Promise.reject(new Error("HTTP 429"))), runsDir: scratch, log });
  const state = shift(run);
  await hook(state);
  assert.equal(loadSummary(scratch, run), undefined);
  assert.match(readEvents(log.path).at(-1)?.message ?? "", /Skipped.*HTTP 429/);
  assert.match(readFileSync(writeReport(scratch, state), "utf8"), /1 fixed/);
  assert.ok(!readFileSync(writeReport(scratch, state), "utf8").includes("<h2>Summary</h2>"));

  for (let i = 0; i < 5; i += 1) await hook(state);
  assert.equal(calls, 3, "three failures in a row and the Reporter is left alone");

  const broke = shift(run, { spentUsd: 1 });
  const other = createReporterHook({ ask: async () => (calls += 1, { text: "x", usage }), runsDir: scratch, log });
  await other(broke);
  assert.equal(calls, 3);
  assert.ok(!existsSync(join(scratch, run, "summary.json")));
});

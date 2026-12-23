import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { buildReportHtml, countResults, verdictLine, writeReport } from "../../src/report/report.ts";
import type { ShiftState } from "../../src/workflow/night.ts";
import { saveResult } from "../../src/workflow/results.ts";
import type { SavedResult } from "../../src/workflow/results.ts";

const scratch = mkdtempSync(join(tmpdir(), "report-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const state: ShiftState = { run: "2026-12-23-r", startedAt: "2026-12-23T00:00:00Z", deadline: "2026-12-23T06:00:00Z", hours: 6, budgetUsd: 2.5, spentUsd: 0.005, modelFailuresInRow: 0, queue: [], jobs: {} };
const none = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
const update = (lib: string, verdict: NonNullable<SavedResult["update"]>["verdict"], summary: string): SavedResult => ({
  id: `update-${lib}`, kind: "update", title: `Update ${lib}`, status: verdict === "safe_checked" || verdict === "unchecked" ? "done" : "needs_human", message: summary, usage: none, finishedAt: "t",
  update: { lib, installed: "1.0.0", latest: "2.0.0", verdict, summary, differences: [], releasesChecked: ["2.0.0"] },
});
const fixed: SavedResult = {
  id: "refund", kind: "fix", title: "Refund bug", status: "done", message: "ok", usage: { inputTokens: 225510, outputTokens: 3941, costUsd: 0.005252 }, finishedAt: "t",
  fix: { sourceFile: "src/services/payments/razorpay.js", findings: [{ check: "invented_refund", title: "A refused refund is reported as SUCCESS", conditions: ["error", "dead"] }], pr: { number: 1, url: "https://github.com/o/r/pull/1" }, testCommit: "a".repeat(40), fixCommit: "b".repeat(40), tests: { tests: 68, fail: 0 }, gate: { status: "OK", url: "https://sonarcloud.io/x" }, merged: true },
};
const rejected: SavedResult = { id: "sonar-x", kind: "fix", title: "S1: unsafe <b>", status: "rejected", message: "the Fire Marshal rejected the fix: a test file was deleted", usage: none, finishedAt: "t", fix: { sourceFile: "src/a.js" } };
const stuck: SavedResult = { id: "sonar-y", kind: "fix", title: "S2", status: "needs_human", message: "failed twice", usage: none, finishedAt: "t" };
const all = [update("zod", "safe_checked", "drills match"), update("dotenv", "unchecked", "tests pass, behaviour not checked"), update("express", "tests_fail", "3 tests fail"), fixed, rejected, stuck];

test("the verdict line counts safe, not-checked, fixed and needs-you apart", () => {
  assert.deepEqual(countResults(all), { updatesChecked: 3, safe: 1, notChecked: 1, fixed: 1, needYou: 2 });
  assert.equal(verdictLine(countResults(all)), "3 updates checked. 1 safe to merge. 1 tests pass, behaviour not checked. 1 fixed. 2 need you.");
});

test("an update that was only tested is never called safe", () => {
  const html = buildReportHtml(state, [update("dotenv", "unchecked", "tests pass, behaviour not checked")]);
  assert.match(html, /0 safe to merge/);
  assert.ok(!/<td>safe to merge/.test(html));
  assert.match(html, /tests pass, behaviour not checked/);
});

test("opens the completed report with a greeting and focuses on the recorded results", () => {
  const html = buildReportHtml({ ...state, ended: "every job is finished" }, all);
  assert.match(html, /<h1>Good morning\.<\/h1>/);
  assert.match(html, /ended: every job is finished/);
  assert.doesNotMatch(html, /planted|pre-planned/);
});

test("a fixed bug shows its proof as links, a bug without evidence says unproven, and text is escaped", () => {
  const html = buildReportHtml(state, all);
  assert.match(html, /<a href="https:\/\/github\.com\/o\/r\/pull\/1">pull request #1<\/a>/);
  assert.match(html, /68 tests, 0 failing/);
  assert.match(html, /<a href="https:\/\/sonarcloud\.io\/x">quality gate OK<\/a>/);
  assert.match(html, /unproven/);
  assert.ok(html.includes("S1: unsafe &lt;b&gt;"));
  assert.ok(!html.includes("<b>"));
  const noEvidence: SavedResult = { ...fixed, fix: { sourceFile: "x.js" } };
  assert.match(buildReportHtml(state, [noEvidence]), /<strong>unproven<\/strong>: no evidence saved/);
});

test("lists rejected fixes, needs-a-human jobs and the cost", () => {
  const html = buildReportHtml(state, all);
  assert.match(html, /a test file was deleted/);
  assert.match(html, /failed twice/);
  assert.match(html, /Spent \$0\.0053 of \$2\.5000 \(225510 input and 3941 output tokens\)/);
});

test("is rebuilt from the saved results after each job", () => {
  const runsDir = join(scratch, "runs");
  saveResult(runsDir, state.run, all[0] as SavedResult);
  const file = writeReport(runsDir, state);
  assert.match(readFileSync(file, "utf8"), /1 updates checked\. 1 safe to merge/);
  saveResult(runsDir, state.run, fixed);
  writeReport(runsDir, state);
  assert.match(readFileSync(file, "utf8"), /1 fixed/);
  assert.ok(!existsSync(`${file}.tmp`));
});

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { AskModel } from "../../src/agents/omega-agents.ts";
import type { GateResult } from "../../src/agents/publisher.ts";
import { eventsPath, openEventLog, readEvents } from "../../src/workflow/event-log.ts";
import { createRunItem } from "../../src/workflow/night-items.ts";
import type { ItemEnv } from "../../src/workflow/night-items.ts";
import { loadResults } from "../../src/workflow/results.ts";
import { FIXED, fakePublisher, fakeRunner, makeTarget, write } from "../helpers/fakes.ts";

const scratch = mkdtempSync(join(tmpdir(), "retry-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const failed: GateResult = { status: "ERROR", detail: "new_reliability_rating is 4", url: "https://sonarcloud.io/x", issues: ["typescript:S2871 in src/pay.js:1: sort with a compare function"] };
const passed: GateResult = { status: "OK", detail: "gate passed" };
const issue = { key: "AaRetry0001", rule: "typescript:S2871", kind: "bug", severity: "CRITICAL", file: "src/pay.js", line: 1, message: "sort with a compare function" };
const probe: ItemEnv["probe"] = { covered: () => false, versions: async () => ({ installed: "1", latest: "1", between: [] }), check: async () => ({ tests: { ok: true, tests: 1, fail: 0 } }), cleanup: () => undefined };
const fix = (wt: string) => write(wt, "src/pay.js", FIXED);

// Each test gets its own run name, because the saved progress is keyed by it.
async function setup(run: string, gates: GateResult[], attempts = 2, ask?: AskModel) {
  const base = fakePublisher();
  let prs = 0;
  const publisher = {
    ...base,
    openPr: async ({ branch }: { branch: string }) => (base.calls.push(`open ${branch}`), { number: (prs += 1), url: `https://github.com/example/target/pull/${prs}` }),
    waitForGate: async ({ sha }: { sha: string }) => (base.calls.push(`gate ${sha.slice(0, 7)}`), gates.shift() ?? failed),
  };
  const runner = fakeRunner(Array.from({ length: attempts }, () => fix));
  const runsDir = join(scratch, "runs");
  const env: ItemEnv = {
    run, runsDir, stateDir: join(scratch, "state"), targetDir: await makeTarget(), worktreeRoot: join(scratch, "wt"), runner, publisher,
    log: openEventLog(eventsPath(runsDir, run)), probe, ...(ask === undefined ? {} : { ask }),
  };
  return { env, runner, calls: base.calls, run: createRunItem(env) };
}
const job = { id: "sonar-aaretry0001", kind: "fix" as const, data: { source: "sonar", issue } };

test("a failed gate closes the pull request, gives Tirion the failed conditions, and merges the second attempt", async () => {
  const s = await setup("2026-12-24-retrya", [failed, passed]);
  const result = await s.run(job);
  assert.equal(result.status, "done");
  assert.match(result.message, /second attempt/);
  assert.ok(Math.abs(result.costUsd - 0.002) < 1e-9, "both attempts are paid for");
  assert.equal(s.runner.requests.length, 2);
  assert.doesNotMatch(s.runner.requests[0]?.prompt ?? "", /quality gate failed/);
  assert.match(s.runner.requests[1]?.prompt ?? "", /new_reliability_rating is 4/);
  assert.match(s.runner.requests[1]?.prompt ?? "", /typescript:S2871 in src\/pay\.js:1/);
  const opened = s.calls.filter((c) => c.startsWith("open "));
  assert.equal(opened.length, 2);
  assert.match(opened[1] ?? "", /-retry$/);
  assert.ok(s.calls.includes("close 1"));
  assert.ok((s.calls.at(-1) ?? "").startsWith("merge 2 "));
  assert.ok(!s.calls.some((c) => c.startsWith("merge 1")));
  assert.equal(loadResults(s.env.runsDir, "2026-12-24-retrya")[0]?.fix?.retry?.firstPr.number, 1);
});

test("a second failed gate is marked needs a human and nothing merges", async () => {
  const s = await setup("2026-12-24-retryb", [failed, failed]);
  const result = await s.run(job);
  assert.equal(result.status, "needs_human");
  assert.match(result.message, /second attempt failed too/);
  assert.ok(s.calls.includes("close 1") && s.calls.includes("close 2"));
  assert.ok(!s.calls.some((c) => c.startsWith("merge")));
  assert.equal(s.runner.requests.length, 2, "no third attempt");
  const events = readEvents(eventsPath(s.env.runsDir, "2026-12-24-retryb"));
  assert.ok(events.some((e) => e.agent === "fire-marshal" && e.state === "parked" && /Needs a human/.test(e.message)));
  assert.equal(loadResults(s.env.runsDir, "2026-12-24-retryb")[0]?.status, "needs_human");
});

test("a gate that times out is not a failed condition, so Tirion is not asked again", async () => {
  const s = await setup("2026-12-24-retryc", [{ status: "TIMEOUT", detail: "no analysis" }]);
  const result = await s.run(job);
  assert.equal(result.status, "rejected");
  assert.equal(s.runner.requests.length, 1);
  assert.equal(s.calls.filter((c) => c.startsWith("open ")).length, 1);
});

test("the Investigator's notes reach the Medic, and a failing model is skipped without stopping the job", async () => {
  const asked: string[] = [];
  const ask: AskModel = async (agent, input) => {
    asked.push(`${agent.name} ${input}`);
    return { text: JSON.stringify({ findings: [{ title: "sort", line: 1, explanation: "The default sort compares strings." }] }), usage: { inputTokens: 50, outputTokens: 10, costUsd: 0.0003 } };
  };
  const s = await setup("2026-12-24-retryd", [passed], 1, ask);
  const result = await s.run(job);
  assert.equal(result.status, "done");
  assert.ok(Math.abs(result.costUsd - 0.0013) < 1e-9, "the Investigator's cost is part of the job");
  assert.match(s.runner.requests[0]?.prompt ?? "", /Notes from the Investigator[\s\S]*src\/pay\.js:1[\s\S]*compares strings/);
  assert.match(asked[0] ?? "", /^Investigator /);
  const saved = loadResults(s.env.runsDir, "2026-12-24-retryd")[0];
  assert.equal(saved?.fix?.investigation?.[0]?.line, 1);
  const note = readEvents(eventsPath(s.env.runsDir, "2026-12-24-retryd")).find((e) => e.agent === "investigator" && e.line === 1);
  assert.equal(note?.evidence[0]?.ref, "src/pay.js:1");

  const broken = await setup("2026-12-24-retrye", [passed], 1, async () => { throw new Error("model down"); });
  const after = await broken.run(job);
  assert.equal(after.status, "done");
  assert.doesNotMatch(broken.runner.requests[0]?.prompt ?? "", /Investigator/);
  assert.match(readEvents(eventsPath(broken.env.runsDir, "2026-12-24-retrye")).find((e) => e.agent === "investigator" && e.state === "failed")?.message ?? "", /Skipped.*model down/);
});

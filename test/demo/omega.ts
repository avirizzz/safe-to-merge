import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JsonObject } from "@future-agi/omega-core";
import { stateOf } from "../../src/workflow/fix-job.ts";
import { omegaFixture } from "./omega-fixture.ts";
import { audit } from "./order-audit.ts";
import { badPatch, goodPatch } from "./ranking.ts";
import type { Gate } from "./omega-fixture.ts";

const scenarios: { id: string; gates: Gate[]; patches: string[]; behavior: boolean; merged: boolean; findings?: string; orderAudit?: true; feedback?: string }[] = [
  { id: "retry-and-merge", gates: ["ERROR", "OK"], patches: [goodPatch, goodPatch.replace("a, b", "left, right").replace("a - b", "left - right")], behavior: true, merged: true },
  { id: "stale-green", gates: ["stale"], patches: [goodPatch], behavior: true, merged: false, findings: "no analysis of" },
  { id: "green-but-wrong-without-behavior-check", gates: ["OK"], patches: [badPatch], behavior: false, merged: true },
  { id: "green-but-wrong-held", gates: ["OK"], patches: [badPatch], behavior: true, merged: false, findings: "ranking must sort the caller's array in place" },
  { id: "order-audit-green-but-wrong", gates: ["OK", "OK"], patches: [audit.rejectedPatch, audit.rejectedPatch], behavior: false, merged: false, orderAudit: true, findings: audit.baselineFailure, feedback: audit.baselineFailure },
  { id: "order-audit-corrected-retry", gates: ["OK", "OK"], patches: [audit.rejectedPatch, audit.repair], behavior: false, merged: true, orderAudit: true, feedback: audit.baselineFailure },
  { id: "order-audit-good-control", gates: ["OK"], patches: [audit.repair], behavior: false, merged: true, orderAudit: true },
];

export async function runDemo() {
  const scratch = mkdtempSync(join(tmpdir(), "mergesafe-eval-"));
  const originalHome = process.env["OMEGA_HOME"];
  process.env["OMEGA_HOME"] = join(scratch, "omega-home");
  try {
    const results = [];
    for (const scenario of scenarios) {
      const { app, workflow, input, calls, heads, requests, baselineCheck } = await omegaFixture(scratch, scenario.id, scenario.gates, scenario.patches, scenario.behavior, scenario.orderAudit ? audit : undefined);
      const result = await app.evaluateWorkflow(workflow, {
        id: "mergesafe-verification",
        cases: [{ id: scenario.id, input }],
        judges: [
          { kind: "workflow.status", params: { status: "succeeded" } },
          { kind: "workflow.node.sequence", params: { ids: ["investigator", "medic", "fire_marshal", "gate_retry", "merge"] } },
          { kind: "output.contains", params: { text: [`"merged":${scenario.merged}`] } },
        ],
      });
      const row = result.caseResults[0];
      assert.ok(row);
      assert.equal(result.passed, true, JSON.stringify(row.judgeResults));
      const state = stateOf(row.output.output as JsonObject);
      assert.equal(state.merged, scenario.merged);
      assert.ok(row.traceEvents.length > 0, "Omega must return trace events");
      assert.equal(requests.length, scenario.patches.length);
      assert.match(requests[0]?.prompt ?? "", /Notes from the Investigator/);
      assert.ok(requests[0]?.prompt.includes(scenario.orderAudit ? audit.finding : "default sort compares strings"));
      assert.equal(calls.filter((call) => call.startsWith("open ")).length, scenario.patches.length);
      const merges = calls.filter((call) => call.startsWith("merge "));
      assert.deepEqual(merges, scenario.merged ? [`merge ${scenario.patches.length} ${heads.at(-1)}`] : []);
      assert.ok(state.marshal !== undefined && "gate" in state.marshal);
      assert.equal(state.marshal.gate?.status, scenario.gates.at(-1) === "stale" ? "TIMEOUT" : "OK");
      if (scenario.findings !== undefined) assert.ok(state.marshal.rejected.some((detail) => detail.includes(scenario.findings as string)));
      if (scenario.patches.length === 2) {
        assert.ok(calls.includes("close 1"));
        if (scenario.patches[0] !== scenario.patches[1]) assert.notEqual(heads[0], heads[1]);
        assert.ok(requests[1]?.prompt.includes(scenario.feedback ?? "new_reliability_rating is 2"));
        if (scenario.orderAudit) {
          assert.equal(state.retry?.firstVerdict.gate?.status, "OK");
          assert.equal(state.retry?.firstVerdict.behavior?.status, "fail");
        }
      }
      const steps = row.traceEvents.filter((event) => event.kind === "workflow.step.finished").map(({ timestamp, data }) => ({ timestamp, node: data["nodeId"] }));
      assert.ok(steps.some((step) => step.node === "fire_marshal"), "record the Fire Marshal in the Omega trace");
      results.push({
        scenario: scenario.id, omegaJudges: row.judgeResults.map(({ kind, reason }) => ({ kind, reason })),
        trace: { id: row.traceId, events: row.traceEvents.length, steps }, baselineCheck: baselineCheck.detail,
        tests: state.marshal.tests, gate: state.marshal.gate?.status, decision: state.merged ? "merge" : "hold",
        receipt: { candidate: state.marshal.headSha, behavior: state.marshal.behavior, firstAttempt: state.retry === undefined ? undefined : { commit: state.retry.firstSha, gate: state.retry.firstVerdict.gate?.status, behavior: state.retry.firstVerdict.behavior } },
        mergeDecision: state.mergeDecision,
        reasons: state.marshal.rejected, simulatedPublisherCalls: calls,
      });
    }
    return { mode: "Local fixtures: scripted model responses and SonarQube API; no network or GitHub writes", recordedAuditCase: audit.historical, results };
  } finally {
    if (originalHome === undefined) delete process.env["OMEGA_HOME"];
    else process.env["OMEGA_HOME"] = originalHome;
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main) console.log(JSON.stringify(await runDemo(), null, 2));

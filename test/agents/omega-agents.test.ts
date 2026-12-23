import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { ModelProvider } from "@future-agi/omega-core";
import { investigate } from "../../src/agents/investigator.ts";
import { createOmegaAsk } from "../../src/agents/omega-agents.ts";
import { eventsPath, openEventLog, readEvents } from "../../src/workflow/event-log.ts";
import { makeTarget } from "../helpers/fakes.ts";

const scratch = mkdtempSync(join(tmpdir(), "omega-agents-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const MODEL = "openrouter:example/model";
// A scripted model behind the real Omega agent runtime, so the agent code runs as it does in a shift.
function provider(answer: () => string, seen: string[] = []): ModelProvider {
  return {
    id: MODEL,
    supports: ["text"],
    generate: async (request) => {
      seen.push(JSON.stringify(request));
      return { content: answer(), usage: { inputTokens: 120, outputTokens: 30, providerReportedCost: 0.0004 } };
    },
  };
}

test("the Investigator is a real Omega agent: it names a line, keeps its tokens and cost, and logs the evidence", async () => {
  const seen: string[] = [];
  const ask = createOmegaAsk(MODEL, { stateDir: scratch, providers: [provider(() => JSON.stringify({ findings: [{ title: "Refund reported as success", line: 3, explanation: "The catch block returns SUCCESS." }, { title: "Guess", line: 999, explanation: "A line the source does not show." }] }), seen)] });
  const log = openEventLog(eventsPath(scratch, "2026-12-24-omega"));
  const result = await investigate({ ask, log, job: "refund", sourceFile: "src/pay.js", targetDir: await makeTarget(), focus: { symbol: "refund" }, findings: [{ title: "Refund reported as success", detail: "Shown under: error." }] });
  assert.deepEqual(result.usage, { inputTokens: 120, outputTokens: 30, costUsd: 0.0004 });
  assert.deepEqual(result.findings.map((f) => f.line), [3, undefined], "a line outside the source window is dropped, not trusted");
  assert.match(result.notes, /src\/pay\.js:3/);
  assert.match(seen.join(), /3: +return \{ status:/, "the model is given numbered source lines");
  const events = readEvents(log.path);
  assert.equal(events.find((e) => e.line === 3)?.evidence[0]?.ref, "src/pay.js:3");
  assert.match(events.at(-1)?.message ?? "", /120 input and 30 output tokens, \$0\.000400/);
});

test("a failing or useless model is skipped, and the job carries on", async () => {
  const log = openEventLog(eventsPath(scratch, "2026-12-24-omega-fail"));
  const base = { log, job: "refund", sourceFile: "src/pay.js", targetDir: await makeTarget(), findings: [{ title: "t", detail: "d" }] };
  const down = await investigate({ ...base, ask: async () => { throw new Error("HTTP 503"); } });
  assert.match(down.skipped ?? "", /HTTP 503/);
  assert.equal(down.notes, "");
  const rambling = await investigate({ ...base, ask: createOmegaAsk(MODEL, { stateDir: scratch, providers: [provider(() => "I could not tell.")] }) });
  assert.match(rambling.skipped ?? "", /no usable explanation/);
  assert.equal(rambling.usage.costUsd, 0.0004, "a call that was paid for is still counted");
  assert.equal(readEvents(log.path).filter((e) => e.state === "failed").length, 2);
});

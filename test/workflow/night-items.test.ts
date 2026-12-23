import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { UpdateProbe } from "../../src/agents/updates.ts";
import { eventsPath, openEventLog, readEvents } from "../../src/workflow/event-log.ts";
import { buildQueue, createRunItem, updateId } from "../../src/workflow/night-items.ts";
import { loadResults } from "../../src/workflow/results.ts";
import { FIXED, fakePublisher, fakeRunner, makeTarget, write } from "../helpers/fakes.ts";

const scratch = mkdtempSync(join(tmpdir(), "items-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const RUN = "2026-12-23-items";
const probe = (verdict: "unchecked" | "broken"): UpdateProbe & { cleanup(lib: string): void; cleaned: string[] } => {
  const cleaned: string[] = [];
  return {
    cleaned,
    covered: () => false,
    versions: async () => ({ installed: "1.0.0", latest: "2.0.0", between: ["2.0.0"] }),
    check: async (_lib, version) => ({ tests: { ok: verdict === "unchecked" || version === "1.0.0", tests: 5, fail: verdict === "unchecked" ? 0 : 2 } }),
    cleanup: (lib) => void cleaned.push(lib),
  };
};

async function env(p: ReturnType<typeof probe>) {
  const targetDir = await makeTarget();
  const runsDir = join(scratch, "runs");
  return { run: RUN, runsDir, stateDir: join(scratch, "state"), targetDir, worktreeRoot: join(scratch, "wt"), runner: fakeRunner([(wt) => write(wt, "src/pay.js", FIXED)]), publisher: fakePublisher(), log: openEventLog(eventsPath(runsDir, RUN)), probe: p };
}

test("the queue is the refund bug, then Sonar issues with security first, then the ten libraries", async () => {
  const targetDir = await makeTarget();
  const fetchJson = async (url: string) =>
    url.includes("/hotspots/")
      ? { hotspots: [] }
      : { issues: [
          { key: "K1", rule: "js:S1", type: "CODE_SMELL", severity: "MAJOR", component: "p:src/pay.js", line: 1, message: "smell" },
          { key: "K2", rule: "jssecurity:S2", type: "VULNERABILITY", severity: "HIGH", component: "p:src/pay.js", line: 1, message: "vuln" },
          { key: "K3", rule: "js:S3", type: "BUG", severity: "MAJOR", component: "p:src/gone.js", line: 1, message: "file no longer exists" },
        ] };
  const queue = await buildQueue({ sonarProjectKey: "p", targetDir, fetchJson });
  assert.deepEqual(queue.slice(0, 3).map((i) => [i.kind, i.data["source"] ?? i.data["lib"]]), [["fix", "refund"], ["fix", "sonar"], ["fix", "sonar"]]);
  assert.deepEqual(queue.slice(1, 3).map((i) => (i.data["issue"] as { key: string }).key), ["K2", "K1"]);
  assert.equal(queue.filter((i) => i.kind === "update").length, 10);
  assert.equal(new Set(queue.map((i) => i.id)).size, queue.length);
  assert.equal(updateId("@ai-sdk/anthropic"), "update-ai-sdk-anthropic");
});

test("a Sonar issue runs as a one-commit fix job and its result is saved for the report", async () => {
  const e = await env(probe("unchecked"));
  const issue = { key: "AaItems001", rule: "jssecurity:S1", kind: "vulnerability", severity: "HIGH", file: "src/pay.js", message: "unsafe" };
  const result = await createRunItem(e)({ id: "sonar-aaitems001", kind: "fix", data: { source: "sonar", issue } });
  assert.equal(result.status, "done");
  assert.ok(Math.abs(result.costUsd - 0.001) < 1e-9);
  const saved = loadResults(e.runsDir, RUN).find((r) => r.id === "sonar-aaitems001");
  assert.equal(saved?.fix?.merged, true);
  assert.equal(saved?.fix?.issue?.rule, "jssecurity:S1");
  assert.equal(saved?.fix?.gate?.status, "OK");
});

test("an update check is saved, logged with evidence, cleaned up, and never called safe without a drill", async () => {
  const p = probe("unchecked");
  const e = await env(p);
  const result = await createRunItem(e)({ id: updateId("zod"), kind: "update", data: { lib: "zod" } });
  assert.equal(result.status, "done");
  assert.match(result.message, /tests pass, behaviour not checked/);
  assert.deepEqual(p.cleaned, ["zod"]);
  const saved = loadResults(e.runsDir, RUN).find((r) => r.id === "update-zod");
  assert.equal(saved?.update?.verdict, "unchecked");
  const last = readEvents(eventsPath(e.runsDir, RUN)).at(-1);
  assert.equal(last?.state, "done");
  assert.equal(last?.evidence[0]?.kind, "test");
  assert.match(readFileSync(last?.evidence[0]?.ref ?? "", "utf8").length > 0 ? "ok" : "", /ok/);
});

test("an update whose tests fail needs a human and names the first release", async () => {
  const e = await env(probe("broken"));
  const result = await createRunItem(e)({ id: updateId("express"), kind: "update", data: { lib: "express" } });
  assert.equal(result.status, "needs_human");
  assert.match(result.message, /first release that shows it is 2\.0\.0/);
});

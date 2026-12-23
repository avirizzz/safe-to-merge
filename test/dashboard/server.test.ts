import assert from "node:assert/strict";
import { once } from "node:events";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { evidenceHref } from "../../src/dashboard/evidence.ts";
import { createDashboard, HOST } from "../../src/dashboard/server.ts";
import { openEventLog } from "../../src/workflow/event-log.ts";

const run = "2026-12-23-trial2";

async function launch(t: TestContext, runsDir: string, pinned: string | undefined = run) {
  const server = createDashboard({ runsDir, ...(pinned === undefined ? {} : { run: pinned }), render: (view) => `${view.live ? "live" : "saved"}: ${view.counts.bugs} bugs` });
  server.listen(0, HOST);
  await once(server, "listening");
  t.after(() => new Promise<void>((done, fail) => server.close((e) => e === undefined ? done() : fail(e))));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://${HOST}:${address.port}`;
}

test("follows a live run without creating or repairing its files", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "dashboard-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const url = await launch(t, folder);
  assert.equal(await (await fetch(url)).text(), "saved: 0 bugs");
  const file = join(folder, run, "events.jsonl");
  openEventLog(file).append({ agent: "arsonist", job: "refunds", state: "failed", message: "finding", evidence: [{ kind: "drill", label: "proof", ref: `runs/${run}/drills/refund-error.json` }] });
  const content = `${readFileSync(file, "utf8")}{"id":`;
  writeFileSync(file, content);
  assert.equal(await (await fetch(url)).text(), "live: 1 bugs");
  assert.equal(readFileSync(file, "utf8"), content);
});

test("only read requests from the loopback hostname can open logged evidence", async (t) => {
  const url = await launch(t, "runs");
  const page = await fetch(url);
  assert.equal(await page.text(), "saved: 3 bugs");
  assert.match(page.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  assert.equal((await fetch(url, { method: "HEAD" })).status, 200);
  assert.equal((await fetch(url, { method: "POST" })).status, 405);
  const drill = await fetch(`${url}/evidence/drills/refund-error.json`);
  assert.equal(drill.status, 200);
  assert.match(drill.headers.get("content-type") ?? "", /application\/json/);
  assert.equal((await fetch(`${url}/evidence/%2e%2e/summary.json`)).status, 404);
  assert.equal((await fetch(`${url}/events.jsonl`)).status, 404);
  const status = await new Promise<number | undefined>((done, fail) => {
    request(url, { headers: { Host: "not-local.example" } }, (res) => { res.resume(); done(res.statusCode); }).on("error", fail).end();
  });
  assert.equal(status, 403);
});

test("the PDF is gated on completion and includes every log stream and linked artifact", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "dashboard-pdf-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, run);
  mkdirSync(join(folder, "results"), { recursive: true });
  const shift = join(folder, "shift.log");
  const start = `2026-12-23T00:00:00.000Z started run ${run}: 1 hours, deadline 2026-12-23T01:00:00.000Z, budget $1\n`;
  writeFileSync(shift, start);
  writeFileSync(join(folder, "guard.log"), "guard sample: disk_free_gb=200\n");
  writeFileSync(join(folder, "results", "job.json"), '{"result":"verification details"}');
  writeFileSync(join(folder, "results", "unlinked.json"), '{"result":"not in export"}');
  const log = openEventLog(join(folder, "events.jsonl"));
  for (let i = 0; i < 70; i++) log.append({ agent: "test", job: "job", state: "done", message: `Event detail ${i}` });
  log.append({ agent: "test", job: "job", state: "done", message: "Final (agent) test: café", evidence: [{ kind: "test", label: "result", ref: `runs/${run}/results/job.json` }] });
  const url = `${await launch(t, root)}/technical-report.pdf`;
  assert.equal((await fetch(url)).status, 404);
  assert.equal((await fetch(url, { method: "HEAD" })).status, 404);
  appendFileSync(shift, "2026-12-23T01:00:00.000Z shift ends: the deadline passed. 1 jobs finished, spent $0.040000\n");
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.equal(response.headers.get("content-disposition"), `attachment; filename="safe-to-merge-${run}.pdf"`);
  const pdf = Buffer.from(await response.arrayBuffer()).toString("ascii");
  assert.match(pdf, /^%PDF-1\.4/);
  // PDF wraps long log rows across separate text operations.
  const logText = Array.from(pdf.matchAll(/^\((.*)\) Tj T\*$/gm), ([, line]) => line).join("");
  assert.match(logText, /Event detail 0/);
  assert.match(logText, /Event detail 69/);
  assert.ok(logText.includes(String.raw`Final \(agent\) test: caf\\u{e9}`));
  assert.match(logText, /shift ends: the deadline passed/);
  assert.match(pdf, /Model cost: \$0\.040000/);
  assert.match(pdf, /guard sample/);
  assert.match(pdf, /verification details/);
  assert.doesNotMatch(pdf, /not in export/);
  assert.match(pdf, /Page 2/);
  const offset = Number(/startxref\n(\d+)\n%%EOF/.exec(pdf)?.[1]);
  assert.equal(pdf.slice(offset, offset + 4), "xref");
  assert.equal((await fetch(url, { method: "HEAD" })).status, 200);
  appendFileSync(shift, start.replace("started", "resumed"));
  assert.equal((await fetch(url)).status, 404);
});

test("legacy single-job recordings need their saved completion summary for a PDF", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "dashboard-legacy-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  openEventLog(join(root, run, "events.jsonl")).append({ agent: "arsonist", job: "job", state: "done", message: "Checked" });
  const url = `${await launch(t, root)}/technical-report.pdf`;
  assert.equal((await fetch(url)).status, 404);
  writeFileSync(join(root, run, "summary.json"), JSON.stringify({ runId: run }));
  assert.equal((await fetch(url)).status, 200);
});

test("rejects unlogged and symlinked artifacts and non-evidence URLs", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "dashboard-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const dir = join(folder, run, "drills");
  mkdirSync(dir, { recursive: true });
  const file = join(folder, "other.json");
  writeFileSync(file, "{}");
  symlinkSync(file, join(dir, "linked.json"));
  writeFileSync(join(dir, "unlogged.json"), "{}");
  openEventLog(join(folder, run, "events.jsonl")).append({ agent: "arsonist", job: "refunds", state: "failed", message: "finding", evidence: [{ kind: "drill", label: "proof", ref: `runs/${run}/drills/linked.json` }] });
  const url = await launch(t, folder);
  assert.equal((await fetch(`${url}/evidence/drills/linked.json`)).status, 404);
  assert.equal((await fetch(`${url}/evidence/drills/unlogged.json`)).status, 404);
  assert.equal(evidenceHref(run, { kind: "pr", label: "PR", ref: "javascript:alert(1)" }), undefined);
  assert.equal(evidenceHref(run, { kind: "drill", label: "drill", ref: `runs/${run}/drills/../summary.json` }), undefined);
  assert.match(evidenceHref(run, { kind: "code", label: "refund", ref: "src/refund.js:12" }) ?? "", /refund\.js#L12$/);
});

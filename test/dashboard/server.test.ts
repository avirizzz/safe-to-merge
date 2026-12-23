import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { evidenceHref } from "../../src/dashboard/evidence.ts";
import { createDashboard, HOST } from "../../src/dashboard/server.ts";
import { openEventLog } from "../../src/workflow/event-log.ts";

const run = "2026-12-23-trial2";

async function launch(t: TestContext, runsDir: string, mode: "recording" | "live" = "recording") {
  const server = createDashboard({ runsDir, run, mode, render: (view) => `${view.mode}: ${view.counts.bugs} bugs` });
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
  const url = await launch(t, folder, "live");
  assert.equal(await (await fetch(url)).text(), "live: 0 bugs");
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
  assert.equal(await page.text(), "recording: 3 bugs");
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

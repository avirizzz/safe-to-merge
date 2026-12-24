// Kills a night run midway and checks no finished step runs twice.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadResults } from "../../src/workflow/results.ts";
import { makeTarget } from "../helpers/fakes.ts";

const dir = mkdtempSync(join(tmpdir(), "plug-"));
const target = await makeTarget();
const child = join(import.meta.dirname, "plug-child.ts");
const start = (where: string, fault: Record<string, string> = {}) =>
  spawnSync(process.execPath, [child], {
    env: { PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "", PLUG_DIR: where, PLUG_TARGET: target, ...fault },
    encoding: "utf8",
    timeout: 180_000,
  });
const shiftFile = join(dir, "state", "2026-12-23-plug", "shift.json");
const shift = () => JSON.parse(readFileSync(shiftFile, "utf8")) as { deadline: string; jobs: Record<string, { result?: { status: string } }> };

try {
  // Cuts the second job inside the Fire Marshal step.
  const killed = start(dir, { PLUG_KILL_AT_GATE: "2" });
  assert.equal(killed.signal, "SIGKILL", `the first run should be killed, got ${killed.signal} / ${killed.status}\n${killed.stderr}`);
  const before = shift();
  assert.equal(before.jobs["f1"]?.result?.status, "done");
  assert.equal(before.jobs["f2"]?.result, undefined);

  const resumed = start(dir);
  assert.equal(resumed.status, 0, `the second run should finish\n${resumed.stderr}`);
  const after = shift();
  assert.equal(after.deadline, before.deadline, "a restart must keep the deadline");
  assert.deepEqual(Object.values(after.jobs).map((j) => j.result?.status), ["done", "done", "done", "done"]);

  const lines = readFileSync(join(dir, "steps.log"), "utf8").trim().split("\n");
  const finishedSteps = lines.filter((l) => !/^(pull|gate-start)$/.test(l));
  const twice = finishedSteps.filter((l, i) => finishedSteps.indexOf(l) !== i);
  assert.deepEqual(twice, [], `finished steps ran twice: ${twice.join(", ")}`);
  assert.equal(finishedSteps.filter((l) => l.startsWith("model ")).length, 2, "the model is asked once per fix job");
  assert.equal(finishedSteps.filter((l) => l.startsWith("merge ")).length, 2);
  assert.equal(finishedSteps.filter((l) => l.startsWith("check ")).length, 4);
  assert.equal(lines.filter((l) => l === "gate-start").length, 3, "only the killed step runs again");
  assert.equal(readdirSync(join(dir, "runs", "2026-12-23-plug", "results")).length, 4);
  console.log(`plug-test passed: killed during the second fix job, restarted, ${finishedSteps.length} finished steps each ran once.`);

  const medicFolder = join(dir, "medic");
  mkdirSync(medicFolder);
  const beforePush = start(medicFolder, { PLUG_KILL_AFTER_MEDIC: "1" });
  assert.equal(beforePush.signal, "SIGKILL", beforePush.stderr);
  const checkpoint = join(medicFolder, "state", "2026-12-23-plug", "sonar-aaplug0002.first.medic.json");
  const ready = (JSON.parse(readFileSync(checkpoint, "utf8")) as { outcome: { fixCommit: string; usage: { costUsd: number } } }).outcome;
  assert.ok(!loadResults(join(medicFolder, "runs"), "2026-12-23-plug").some((row) => row.id === "sonar-aaplug0002"));
  const afterMedic = start(medicFolder);
  assert.equal(afterMedic.status, 0, afterMedic.stderr);
  const recovered = loadResults(join(medicFolder, "runs"), "2026-12-23-plug").find((row) => row.id === "sonar-aaplug0002");
  assert.equal(recovered?.status, "done");
  assert.equal(recovered?.fix?.headSha, ready.fixCommit);
  assert.equal(recovered?.usage.costUsd, ready.usage.costUsd);
  const medicLog = readFileSync(join(medicFolder, "steps.log"), "utf8").trim().split("\n");
  assert.equal(medicLog.filter((line) => line.startsWith("model ")).length, 2);
  assert.equal(medicLog.filter((line) => line.startsWith("open ")).length, 2);
  console.log(`Medic recovery: reused ${ready.fixCommit.slice(0, 7)} after SIGKILL; 0 repeated model calls or pull requests`);

  for (const outcome of ["accepted", "wrong", "missing"]) {
    const folder = join(dir, outcome);
    mkdirSync(folder);
    const interrupted = start(folder, { PLUG_KILL_AT_MERGE: outcome });
    assert.equal(interrupted.signal, "SIGKILL", interrupted.stderr);
    const server = join(folder, "server-pr-2.json");
    assert.equal(existsSync(server), outcome !== "missing");
    const intent = JSON.parse(readFileSync(join(folder, "state", "2026-12-23-plug", "sonar-aaplug0002.merge-intent.json"), "utf8")) as { sha: string; number: number };
    assert.equal(intent.number, 2);
    if (outcome === "accepted") assert.deepEqual(JSON.parse(readFileSync(server, "utf8")), { head: intent.sha });
    const incomplete = loadResults(join(folder, "runs"), "2026-12-23-plug");
    assert.ok(incomplete.some((result) => result.id === "sonar-aaplug0001"));
    assert.ok(!incomplete.some((result) => result.id === "sonar-aaplug0002"), "the worker died before saving the second job");
    const restarted = start(folder);
    assert.equal(restarted.status, 0, restarted.stderr);
    const saved = loadResults(join(folder, "runs"), "2026-12-23-plug").find((result) => result.id === "sonar-aaplug0002");
    assert.equal(saved?.fix?.mergeDecision?.status, outcome === "accepted" ? "recovered" : "held");
    assert.equal(saved?.status, outcome === "accepted" ? "done" : "needs_human");
    const history = readFileSync(join(folder, "steps.log"), "utf8").trim().split("\n");
    assert.equal(history.filter((line) => line === "merge 2").length, 1);
    assert.equal(history.filter((line) => line === "reconcile 2").length, 1);
    assert.equal(history.filter((line) => line.startsWith("model ")).length, 2);
    console.log(`merge recovery (${outcome}): ${saved?.fix?.mergeDecision?.status}; 0 duplicate merge requests; 0 repeated model calls`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
  rmSync(target, { recursive: true, force: true });
}

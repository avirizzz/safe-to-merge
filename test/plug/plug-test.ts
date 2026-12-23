// npm run plug-test: kill the night run midway, start it again, and fail if any finished step ran twice.
// It uses a fake model, a fake publisher and a clone of a tiny fake target, so it needs no keys and no network.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeTarget } from "../helpers/fakes.ts";

const dir = mkdtempSync(join(tmpdir(), "plug-"));
const target = await makeTarget();
const child = join(import.meta.dirname, "plug-child.ts");
const start = (killAtGate?: number) =>
  spawnSync(process.execPath, [child], {
    // No keys: the child gets nothing but a path and where to work.
    env: { PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "", PLUG_DIR: dir, PLUG_TARGET: target, ...(killAtGate === undefined ? {} : { PLUG_KILL_AT_GATE: String(killAtGate) }) },
    encoding: "utf8",
    timeout: 180_000,
  });
const shiftFile = join(dir, "state", "2026-12-23-plug", "shift.json");
const shift = () => JSON.parse(readFileSync(shiftFile, "utf8")) as { deadline: string; jobs: Record<string, { result?: { status: string } }> };

try {
  // The second fix job is cut off inside the Fire Marshal step, after its Medic step finished.
  const killed = start(2);
  assert.equal(killed.signal, "SIGKILL", `the first run should be killed, got ${killed.signal} / ${killed.status}\n${killed.stderr}`);
  const before = shift();
  assert.equal(before.jobs["f1"]?.result?.status, "done");
  assert.equal(before.jobs["f2"]?.result, undefined);

  const resumed = start();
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
} finally {
  rmSync(dir, { recursive: true, force: true });
}

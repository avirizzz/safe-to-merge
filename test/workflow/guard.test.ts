import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { guardLine, parseBattery, parseMemory, sampleMachine, startGuard } from "../../src/workflow/guard.ts";

const scratch = mkdtempSync(join(tmpdir(), "guard-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

test("reads memory_pressure and pmset output", () => {
  assert.equal(parseMemory("System-wide memory free percentage: 41%\n"), 41);
  assert.equal(parseMemory("nothing"), null);
  assert.deepEqual(parseBattery("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t85%; discharging"), { percent: 85, onBattery: true });
  assert.deepEqual(parseBattery("Now drawing from 'AC Power'\n -InternalBattery-0\t100%; charged"), { percent: 100, onBattery: false });
  assert.deepEqual(parseBattery(""), { percent: null, onBattery: null });
});

test("a line has a timestamp, disk, memory, load and battery, and unknown values say so", () => {
  const line = guardLine(new Date("2026-12-23T01:00:00.000Z"), { diskFreeGb: 52.3, memoryFreePercent: 40, load1m: 1.2, batteryPercent: null, onBattery: null });
  assert.equal(line, "2026-12-23T01:00:00.000Z disk_free_gb=52.3 memory_free_percent=40 load_1m=1.20 battery_percent=unknown on_battery=unknown");
});

test("the real sample reads the disk of a folder", async () => {
  const sample = await sampleMachine(scratch);
  assert.ok(sample.diskFreeGb !== null && sample.diskFreeGb > 0);
});

test("the guard logs at once and then on every interval, and stops", async () => {
  const file = join(scratch, "nested", "guard.log");
  let n = 0;
  const stop = startGuard(file, { intervalMs: 10, sample: async () => ({ diskFreeGb: (n += 1), memoryFreePercent: 1, batteryPercent: 2, onBattery: false }) });
  await new Promise((done) => setTimeout(done, 80));
  stop();
  const lines = readFileSync(file, "utf8").trim().split("\n");
  assert.ok(lines.length >= 3);
  assert.match(lines[0] ?? "", /disk_free_gb=1 /);
  await new Promise((done) => setTimeout(done, 40));
  assert.equal(readFileSync(file, "utf8").trim().split("\n").length, lines.length);
  assert.ok(existsSync(file));
});

import { appendFileSync, mkdirSync, statfsSync } from "node:fs";
import { execFile } from "node:child_process";
import { loadavg } from "node:os";
import { dirname } from "node:path";
import { findBinary } from "../agents/binaries.ts";

export interface MachineSample {
  diskFreeGb: number | null;
  // Percent of memory that is free, from memory_pressure on macOS (os.freemem() is misleading there).
  memoryFreePercent: number | null;
  load1m?: number;
  batteryPercent: number | null;
  onBattery: boolean | null;
}

const tool = (name: string, args: string[]): Promise<string> =>
  new Promise((done) => {
    try {
      execFile(findBinary(name), args, { timeout: 5000 }, (error, stdout) => done(error === null ? stdout : ""));
    } catch {
      done("");
    }
  });

export const parseMemory = (text: string): number | null => {
  const percent = /free percentage:\s*(\d+)%/i.exec(text)?.[1];
  return percent === undefined ? null : Number(percent);
};

export function parseBattery(text: string): { percent: number | null; onBattery: boolean | null } {
  const percent = /(\d+)%/.exec(text)?.[1];
  const source = /drawing from '([^']+)'/i.exec(text)?.[1];
  return { percent: percent === undefined ? null : Number(percent), onBattery: source === undefined ? null : /battery/i.test(source) };
}

export async function sampleMachine(dir: string): Promise<MachineSample> {
  let diskFreeGb: number | null = null;
  try {
    const fs = statfsSync(dir);
    diskFreeGb = Math.round((fs.bavail * fs.bsize) / 1e8) / 10;
  } catch {
    // A failed read is logged as unknown.
  }
  const battery = parseBattery(await tool("pmset", ["-g", "batt"]));
  return { diskFreeGb, memoryFreePercent: parseMemory(await tool("memory_pressure", ["-Q"])), load1m: loadavg()[0], batteryPercent: battery.percent, onBattery: battery.onBattery };
}

export const guardLine = (at: Date, s: MachineSample): string =>
  `${at.toISOString()} disk_free_gb=${s.diskFreeGb ?? "unknown"} memory_free_percent=${s.memoryFreePercent ?? "unknown"} load_1m=${s.load1m?.toFixed(2) ?? "unknown"} battery_percent=${s.batteryPercent ?? "unknown"} on_battery=${s.onBattery ?? "unknown"}`;

// The Guard only logs. It never pauses or stops anything.
export function startGuard(file: string, options: { dir?: string; intervalMs?: number; sample?: () => Promise<MachineSample>; now?: () => Date } = {}): () => void {
  mkdirSync(dirname(file), { recursive: true });
  const sample = options.sample ?? (() => sampleMachine(options.dir ?? "."));
  const now = options.now ?? (() => new Date());
  const tick = () => void sample().then((s) => appendFileSync(file, `${guardLine(now(), s)}\n`), () => undefined);
  tick();
  const timer = setInterval(tick, options.intervalMs ?? 30_000);
  timer.unref();
  return () => clearInterval(timer);
}

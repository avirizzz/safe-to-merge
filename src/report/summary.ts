import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TirionUsage } from "../agents/tirion-runner.ts";
import { runDir } from "../workflow/event-log.ts";

// What the Reporter model wrote, with what it has cost so far. Saved so a restart keeps both.
export interface ReporterSummary {
  text: string;
  usage: TirionUsage;
  calls: number;
  // How many saved results the text was written from.
  results: number;
  fixResults: number;
  at: string;
}

const summaryFile = (runsDir: string, run: string): string => join(runDir(runsDir, run), "summary.json");

export function loadSummary(runsDir: string, run: string): ReporterSummary | undefined {
  const file = summaryFile(runsDir, run);
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as ReporterSummary;
  } catch {
    return undefined;
  }
}

export function saveSummary(runsDir: string, run: string, summary: ReporterSummary): void {
  mkdirSync(runDir(runsDir, run), { recursive: true });
  writeFileSync(summaryFile(runsDir, run), `${JSON.stringify(summary, null, 2)}\n`);
}

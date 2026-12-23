import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadSummary } from "../report/summary.ts";
import { runDir } from "../workflow/event-log.ts";
import { loadResults } from "../workflow/results.ts";
import type { SavedResult } from "../workflow/results.ts";

export interface Morning {
  results: SavedResult[];
  summary?: string;
}

export function readMorning(runsDir: string, run: string): Morning {
  const results = loadResults(runsDir, run);
  try {
    // A rewritten summary sits beside the shift's own, which stays as the crew wrote it.
    const rewritten = join(runDir(runsDir, run), "brief-summary.json");
    const saved = existsSync(rewritten) ? (JSON.parse(readFileSync(rewritten, "utf8")) as { text?: unknown }) : loadSummary(runsDir, run);
    if (typeof saved?.text === "string") return { results, summary: saved.text };
  } catch {
    return { results };
  }
  return { results };
}

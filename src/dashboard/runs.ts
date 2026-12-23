import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { eventsPath, readEvents, runDir } from "../workflow/event-log.ts";
import { QUIET_MS, shiftMetadata, snapshot } from "./recording.ts";

const optionalLog = (file: string) => existsSync(file) ? readFileSync(file, "utf8") : "";

// A single job has no shift log; its saved summary is the record that it got to the end.
function completedJob(folder: string, run: string): boolean {
  try {
    const summary = JSON.parse(optionalLog(join(folder, "summary.json"))) as { runId?: string } | null;
    return summary?.runId === run;
  } catch {
    return false;
  }
}

// Reads time stamps only, so a damaged run is still picked and reports its own error.
function activity(runsDir: string, name: string, now: number) {
  let folder: string;
  try {
    folder = runDir(runsDir, name);
  } catch {
    return undefined;
  }
  const shiftLog = optionalLog(join(folder, "shift.log"));
  const shift = shiftMetadata(shiftLog, name);
  const eventAt = [...optionalLog(join(folder, "events.jsonl")).matchAll(/"at":"([^"]+)"/g)].at(-1)?.[1];
  const stamps = [eventAt, shift.heartbeat, shift.end].map((s) => Date.parse(s ?? "")).filter(Number.isFinite);
  if (stamps.length === 0) return undefined;
  const at = Math.max(...stamps);
  const ended = shift.end !== undefined || (shiftLog === "" && completedJob(folder, name));
  return { name, at, ended, running: !ended && at > now - QUIET_MS && at < now + QUIET_MS };
}

// Current is the running run if there is one, otherwise the one active last. Finished is what the brief shows.
export function survey(runsDir: string, now = Date.now()) {
  const runs = existsSync(runsDir) ? readdirSync(runsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => activity(runsDir, entry.name, now) ?? []) : [];
  runs.sort((a, b) => Number(b.running) - Number(a.running) || b.at - a.at);
  const finished = runs.filter((r) => r.ended).sort((a, b) => b.at - a.at)[0];
  return { current: runs[0]?.name, running: runs[0]?.running === true, finished: finished?.name };
}

export const latestRun = (runsDir: string, now = Date.now()) => survey(runsDir, now).current;

export function readRun(runsDir: string, run: string | undefined) {
  if (run === undefined) return snapshot("", [], "", "");
  const folder = runDir(runsDir, run);
  // Read completion first, so an export cannot see the end marker but miss earlier events.
  const shiftLog = optionalLog(join(folder, "shift.log"));
  const jobComplete = shiftLog === "" && completedJob(folder, run);
  return snapshot(run, readEvents(eventsPath(runsDir, run)), shiftLog, optionalLog(join(folder, "guard.log")), Date.now(), jobComplete);
}

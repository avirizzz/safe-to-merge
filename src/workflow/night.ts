import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runDir, scrub } from "./event-log.ts";
import type { ItemResult } from "./results.ts";

// A job in the queue. `data` is plain JSON so the whole queue is saved and a restart gets the same one.
export interface QueueItem {
  id: string;
  // fix: uses the model. update: code only.
  kind: "fix" | "update";
  data: Record<string, unknown>;
}

export interface JobRecord {
  attempts: number;
  result?: ItemResult & { finishedAt: string };
}

export interface ShiftState {
  run: string;
  startedAt: string;
  deadline: string;
  hours: number;
  budgetUsd: number;
  spentUsd: number;
  modelFailuresInRow: number;
  lastKind?: QueueItem["kind"];
  queue: QueueItem[] | null;
  jobs: Record<string, JobRecord>;
  ended?: string;
}

export interface NightOptions {
  run: string;
  hours: number;
  budgetUsd: number;
  runsDir: string;
  stateDir: string;
  heartbeatMs?: number;
}

export interface NightDeps {
  now?: () => number;
  buildQueue: () => Promise<QueueItem[]>;
  // Before every job, so later jobs run on the code the earlier ones merged.
  pullTarget: () => Promise<void>;
  runItem: (item: QueueItem) => Promise<ItemResult>;
  afterJob?: (state: ShiftState) => Promise<void> | void;
  afterShift?: (state: ShiftState) => Promise<void> | void;
}

// The spec: after three model failures in a row, stop model work. A job that fails twice needs a person.
export const MODEL_FAILURE_LIMIT = 3;
export const MAX_ATTEMPTS = 2;

const finished = (state: ShiftState, id: string): boolean => state.jobs[id]?.result !== undefined;
const pendingOf = (state: ShiftState, kind: QueueItem["kind"]): QueueItem[] => (state.queue ?? []).filter((i) => i.kind === kind && !finished(state, i.id));

export const modelAllowed = (state: ShiftState): boolean => state.spentUsd < state.budgetUsd && state.modelFailuresInRow < MODEL_FAILURE_LIMIT;

// Fix jobs and update checks take turns, so the free work fills the time between model jobs.
export function pickNext(state: ShiftState): QueueItem | undefined {
  const fix = modelAllowed(state) ? pendingOf(state, "fix")[0] : undefined;
  const update = pendingOf(state, "update")[0];
  if (fix !== undefined && update !== undefined) return state.lastKind === "fix" ? update : fix;
  return fix ?? update;
}

export async function runNight(options: NightOptions, deps: NightDeps): Promise<ShiftState> {
  const now = deps.now ?? Date.now;
  const stateFile = join(runDir(options.stateDir, options.run), "shift.json");
  const logFile = join(runDir(options.runsDir, options.run), "shift.log");
  mkdirSync(dirname(stateFile), { recursive: true });
  mkdirSync(dirname(logFile), { recursive: true });
  const iso = (ms: number) => new Date(ms).toISOString();
  const log = (message: string) => appendFileSync(logFile, `${iso(now())} ${scrub(message)}\n`);
  const save = (s: ShiftState) => {
    writeFileSync(`${stateFile}.tmp`, `${JSON.stringify(s, null, 2)}\n`);
    renameSync(`${stateFile}.tmp`, stateFile);
  };

  // The same command resumes the same run, with the deadline it started with.
  const resumed = existsSync(stateFile);
  const state: ShiftState = resumed
    ? (JSON.parse(readFileSync(stateFile, "utf8")) as ShiftState)
    : { run: options.run, startedAt: iso(now()), deadline: iso(now() + options.hours * 3_600_000), hours: options.hours, budgetUsd: options.budgetUsd, spentUsd: 0, modelFailuresInRow: 0, queue: null, jobs: {} };
  const deadline = Date.parse(state.deadline);
  log(`${resumed ? "resumed" : "started"} run ${state.run}: ${state.hours} hours, deadline ${state.deadline}, budget $${state.budgetUsd}, spent so far $${state.spentUsd.toFixed(6)}`);

  const doneCount = () => Object.values(state.jobs).filter((j) => j.result !== undefined).length;
  const heartbeat = setInterval(() => {
    log(`heartbeat: ${doneCount()} of ${state.queue?.length ?? 0} jobs finished, spent $${state.spentUsd.toFixed(6)} of $${state.budgetUsd}, ${Math.max(0, Math.round((deadline - now()) / 60_000))} minutes left`);
  }, options.heartbeatMs ?? 60_000);
  heartbeat.unref();

  try {
    if (state.queue === null) {
      state.queue = await deps.buildQueue();
      save(state);
      log(`queue built: ${state.queue.filter((i) => i.kind === "fix").length} fix jobs, ${state.queue.filter((i) => i.kind === "update").length} update checks`);
    }

    let reason = "";
    for (;;) {
      if (now() >= deadline) {
        reason = "the deadline passed";
        break;
      }
      const item = pickNext(state);
      if (item === undefined) {
        reason = pendingOf(state, "fix").length > 0 ? `model work stopped (${state.spentUsd >= state.budgetUsd ? "budget spent" : `${MODEL_FAILURE_LIMIT} model failures in a row`}) and no code-only work is left` : "every job is finished";
        break;
      }
      const record = (state.jobs[item.id] ??= { attempts: 0 });
      const began = now();
      state.lastKind = item.kind;
      log(`job ${item.id} (${item.kind}) starts, attempt ${record.attempts + 1}`);
      try {
        await deps.pullTarget();
        const result = await deps.runItem(item);
        record.result = { ...result, finishedAt: iso(now()) };
        state.spentUsd += result.costUsd;
        if (item.kind === "fix" && result.status !== "nothing_to_fix") state.modelFailuresInRow = result.modelFailed ? state.modelFailuresInRow + 1 : 0;
        log(`job ${item.id} ${result.status} in ${Math.round((now() - began) / 1000)}s, ${result.inputTokens} input and ${result.outputTokens} output tokens, $${result.costUsd.toFixed(6)}, total $${state.spentUsd.toFixed(6)}: ${result.message}`);
      } catch (error) {
        record.attempts += 1;
        const text = error instanceof Error ? error.message : String(error);
        log(`job ${item.id} failed (attempt ${record.attempts} of ${MAX_ATTEMPTS}): ${text}`);
        if (record.attempts >= MAX_ATTEMPTS) {
          record.result = { status: "needs_human", message: `failed twice: ${scrub(text).slice(0, 300)}`, costUsd: 0, inputTokens: 0, outputTokens: 0, modelFailed: false, finishedAt: iso(now()) };
          log(`job ${item.id} needs a human after two failures`);
        }
      }
      save(state);
      await deps.afterJob?.(state);
    }
    state.ended = reason;
    await deps.afterShift?.(state);
    save(state);
    log(`shift ends: ${reason}. ${doneCount()} jobs finished, spent $${state.spentUsd.toFixed(6)}`);
    return state;
  } finally {
    clearInterval(heartbeat);
  }
}

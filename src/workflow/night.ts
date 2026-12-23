import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runDir, scrub } from "./event-log.ts";
import type { ItemResult } from "./results.ts";

// Plain JSON, so a restart gets the same queue.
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
  // Default 10 minutes.
  idleMs?: number;
  // Default 30 seconds.
  offlineMs?: number;
}

export interface NightDeps {
  now?: () => number;
  buildQueue: () => Promise<QueueItem[]>;
  // Before every job, to include earlier merges.
  pullTarget: () => Promise<void>;
  runItem: (item: QueueItem) => Promise<ItemResult>;
  afterJob?: (state: ShiftState) => Promise<void> | void;
  afterShift?: (state: ShiftState) => Promise<void> | void;
  // If set, the shift waits for new work until the deadline.
  refreshQueue?: () => Promise<QueueItem[]>;
  sleep?: (ms: number) => Promise<void>;
  // If set, outages pause work and do not count as failed tries.
  online?: () => Promise<boolean>;
}

export const MODEL_FAILURE_LIMIT = 3;
export const MAX_ATTEMPTS = 2;

const finished = (state: ShiftState, id: string): boolean => state.jobs[id]?.result !== undefined;
const pendingOf = (state: ShiftState, kind: QueueItem["kind"]): QueueItem[] => (state.queue ?? []).filter((i) => i.kind === kind && !finished(state, i.id));

export const modelAllowed = (state: ShiftState): boolean => state.spentUsd < state.budgetUsd && state.modelFailuresInRow < MODEL_FAILURE_LIMIT;

// Fix jobs and update checks take turns.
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

  const resumed = existsSync(stateFile);
  const state: ShiftState = resumed
    ? (JSON.parse(readFileSync(stateFile, "utf8")) as ShiftState)
    : { run: options.run, startedAt: iso(now()), deadline: iso(now() + options.hours * 3_600_000), hours: options.hours, budgetUsd: options.budgetUsd, spentUsd: 0, modelFailuresInRow: 0, queue: null, jobs: {} };
  const deadline = Date.parse(state.deadline);
  log(`${resumed ? "resumed" : "started"} run ${state.run}: ${state.hours} hours, deadline ${state.deadline}, budget $${state.budgetUsd}, spent so far $${state.spentUsd.toFixed(6)}`);

  const doneCount = () => Object.values(state.jobs).filter((j) => j.result !== undefined).length;
  const heartbeat = setInterval(() => {
    log(`heartbeat: spent $${state.spentUsd.toFixed(6)} of $${state.budgetUsd}, ${Math.max(0, Math.round((deadline - now()) / 60_000))} minutes left`);
  }, options.heartbeatMs ?? 60_000);
  heartbeat.unref();

  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  // Adds only jobs not seen before.
  const waitForWork = async (refresh: () => Promise<QueueItem[]>) => {
    try {
      const known = new Set((state.queue ?? []).map((i) => i.id));
      const added = (await refresh()).filter((i) => !known.has(i.id));
      if (added.length > 0) {
        state.queue = [...(state.queue ?? []), ...added];
        save(state);
        log("queue refreshed with new work");
        return;
      }
    } catch (error) {
      log(`queue refresh failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    const wait = Math.min(options.idleMs ?? 600_000, Math.max(0, deadline - now()));
    log(`no job can run now; looking for new work again in ${Math.round(wait / 60_000)} minutes, until the deadline`);
    await sleep(wait);
  };

  // Offline, a job would burn both tries in seconds, so wait.
  const waitForInternet = async (online: () => Promise<boolean>) => {
    const since = now();
    log("no internet connection: no job starts until it is back");
    while (now() < deadline) {
      if (await online()) {
        log(`the internet is back after ${Math.round((now() - since) / 1000)} seconds`);
        return;
      }
      await sleep(Math.min(options.offlineMs ?? 30_000, Math.max(0, deadline - now())));
    }
  };

  try {
    if (state.queue === null) {
      state.queue = await deps.buildQueue();
      save(state);
      log("queue built");
    }

    let reason = "";
    for (;;) {
      if (now() >= deadline) {
        reason = "the deadline passed";
        break;
      }
      const item = pickNext(state);
      if (item === undefined) {
        // Nothing can run now; the shift still lasts to its deadline.
        if (deps.refreshQueue !== undefined && now() < deadline) {
          await waitForWork(deps.refreshQueue);
          // The failures may have been an outage.
          if (state.modelFailuresInRow >= MODEL_FAILURE_LIMIT) {
            state.modelFailuresInRow = 0;
            save(state);
            log("model work is allowed again after the wait");
          }
          continue;
        }
        reason = pendingOf(state, "fix").length > 0 ? `model work stopped (${state.spentUsd >= state.budgetUsd ? "budget spent" : `${MODEL_FAILURE_LIMIT} model failures in a row`}) and no code-only work is left` : "every job is finished";
        break;
      }
      if (deps.online !== undefined && !(await deps.online())) {
        await waitForInternet(deps.online);
        continue;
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
        const text = error instanceof Error ? error.message : String(error);
        // An outage is not a failed try.
        if (deps.online !== undefined && !(await deps.online())) {
          log(`job ${item.id} was interrupted: ${text}`);
          await waitForInternet(deps.online);
          continue;
        }
        record.attempts += 1;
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

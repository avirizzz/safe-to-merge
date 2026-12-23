import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { scrub } from "../workflow/event-log.ts";
import { findBinary } from "./binaries.ts";

export interface TirionUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export const NO_USAGE: TirionUsage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };

export function addUsage(a: TirionUsage, b: TirionUsage): TirionUsage {
  return { inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens, costUsd: a.costUsd + b.costUsd };
}

export interface TirionRequest {
  worktree: string;
  prompt: string;
  // Names the saved result file, such as "medic-test-1".
  label: string;
}

export interface TirionResult {
  ok: boolean;
  // Tirion ended its turn, so the worktree is worth judging by code. Its own completion check can
  // fail on a test that is meant to fail, which makes ok false but leaves good work behind.
  usable: boolean;
  exitCode: number;
  finalText: string;
  usage: TirionUsage;
  sessionId?: string;
  error?: string;
  resultFile?: string;
}

// The Medic only sees this, so tests can give it a fake model that edits files.
export type TirionRunner = (request: TirionRequest) => Promise<TirionResult>;

export interface NightConfig {
  profile: string;
  model: string;
}

const NIGHT_NAMES = ["OPENROUTER_API_KEY", "OMEGA_MODEL", "SHIFT_BUDGET_USD", "TIRION_NIGHT_PROFILE", "TIRION_NIGHT_MODEL"];

// Names only, never values. The spec says to refuse to start when any of these is empty.
export function readNightConfig(env: Record<string, string | undefined>): NightConfig {
  const empty = NIGHT_NAMES.filter((name) => (env[name] ?? "").trim() === "");
  if (empty.length > 0) throw new Error(`Refusing to start: these settings are empty: ${empty.join(", ")}`);
  return { profile: env["TIRION_NIGHT_PROFILE"] as string, model: env["TIRION_NIGHT_MODEL"] as string };
}

export interface RunnerOptions {
  resultDir: string;
  env: Record<string, string | undefined>;
  timeoutSeconds?: number;
  maxModelRequests?: number;
}

export function tirionArgs(config: NightConfig, request: TirionRequest, resultFile: string, options: Pick<RunnerOptions, "timeoutSeconds" | "maxModelRequests">): string[] {
  return [
    "--cd", request.worktree,
    "--mode", "build",
    "--prompt-permission-mode", "fail-on-ask",
    "--timeout", String(options.timeoutSeconds ?? 1200),
    "--max-model-requests", String(options.maxModelRequests ?? 40),
    "--format", "result-json",
    "--result-file", resultFile,
    "--build-provider-profile", config.profile,
    "--build-base-model", config.model,
    "--prompt", request.prompt,
  ];
}

const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

export function parseTirionResult(json: unknown, exitCode: number): TirionResult {
  const result = (json ?? {}) as { outcome?: { status?: string; reason?: string }; final_text?: string; session_id?: string; error?: string; usage?: { turn?: Record<string, unknown> } };
  const turn = result.usage?.turn ?? {};
  const ok = exitCode === 0 && result.outcome?.status === "completed";
  // Exit 1 with this one reason means the model finished and only its own check was unhappy.
  // Timeouts (143), lost connections (75), refusals and failed starts stay unusable.
  const checkFailed = exitCode === 1 && result.outcome?.status === "incomplete" && result.outcome.reason === "recovery_exhausted";
  return {
    ok,
    usable: ok || checkFailed,
    exitCode,
    finalText: result.final_text ?? "",
    usage: { inputTokens: num(turn["input_tokens"]), outputTokens: num(turn["output_tokens"]), costUsd: num(turn["estimated_usd_micros"]) / 1e6 },
    ...(result.session_id === undefined ? {} : { sessionId: result.session_id }),
    ...(result.error === undefined ? {} : { error: scrub(result.error) }),
  };
}

// The child gets only what Tirion needs. The Sonar token and the rest of .env stay out.
function childEnv(env: Record<string, string | undefined>): Record<string, string> {
  const keep = ["PATH", "HOME", "TMPDIR", "OPENROUTER_API_KEY", "TIRION_NIGHT_PROFILE", "TIRION_NIGHT_MODEL", "TIRION_HOME"];
  return Object.fromEntries(keep.flatMap((name) => (env[name] === undefined ? [] : [[name, env[name] as string]])));
}

export function createTirionRunner(config: NightConfig, options: RunnerOptions): TirionRunner {
  return async (request) => {
    mkdirSync(options.resultDir, { recursive: true });
    const resultFile = resolve(join(options.resultDir, `${request.label}.json`));
    const child = spawn(findBinary("tirion", { override: options.env["TIRION_BIN"] }), tirionArgs(config, request, resultFile, options), { env: childEnv(options.env), stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => (stderr = (stderr + chunk.toString("utf8")).slice(-2000)));
    const exitCode = await new Promise<number>((done) => {
      child.on("error", () => done(127));
      child.on("close", (code) => done(code ?? 1));
    });
    const json: unknown = existsSync(resultFile) ? JSON.parse(readFileSync(resultFile, "utf8")) : undefined;
    const parsed = parseTirionResult(json, exitCode);
    return { ...parsed, resultFile, ...(parsed.ok || parsed.error !== undefined ? {} : { error: scrub(stderr.slice(-300)) }) };
  };
}

import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { scrub } from "../workflow/event-log.ts";
import { startFakeRazorpay } from "./fake-razorpay.ts";
import type { Condition, IssuedRefund, RecordedRequest } from "./fake-razorpay.ts";
import { assertNoRealRazorpayKeys } from "./safety.ts";

export const defaultTargetDir = resolve(import.meta.dirname, "../../../payzorray-target");
export const DRILL_TIMEOUT_MS = 5000;

export interface DrillCall {
  name: string;
  args: unknown[];
}

export interface DrillOptions {
  condition: Condition;
  call: DrillCall;
  targetDir?: string;
  timeoutMs?: number;
}

export interface CallOutcome {
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface DrillResult {
  condition: Condition;
  call: DrillCall;
  requests: RecordedRequest[];
  refunds: IssuedRefund[];
  timedOut: boolean;
  exitCode: number | null;
  waitMs: number;
  outcome: CallOutcome | undefined;
  stderrTail: string;
}

function parseOutcome(stdout: string): CallOutcome | undefined {
  const line = stdout.split("\n").find((l) => l.startsWith("RESULT:"));
  if (line === undefined) return undefined;
  try {
    return JSON.parse(line.slice("RESULT:".length)) as CallOutcome;
  } catch {
    return undefined;
  }
}

const harness = (file: string) => resolve(import.meta.dirname, "harness", file);

export async function runDrill(options: DrillOptions): Promise<DrillResult> {
  assertNoRealRazorpayKeys(process.env);
  const targetDir = options.targetDir ?? defaultTargetDir;
  const timeoutMs = options.timeoutMs ?? DRILL_TIMEOUT_MS;
  const fake = await startFakeRazorpay({ condition: options.condition });
  try {
    // Fake keys only: the child never sees the real environment.
    const env = {
      PATH: process.env["PATH"] ?? "",
      RAZORPAY_KEY_ID: "fake_key_id",
      RAZORPAY_KEY_SECRET: "fake_key_secret",
      FAKE_RAZORPAY_URL: fake.url,
      TARGET_DIR: targetDir,
      CALL_NAME: options.call.name,
      CALL_ARGS: JSON.stringify(options.call.args),
    };
    const child = spawn(process.execPath, ["--require", harness("preload.cjs"), harness("call.cjs")], { cwd: targetDir, env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));

    const started = Date.now();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    const exitCode = await new Promise<number | null>((done) => child.on("close", done));
    clearTimeout(timer);

    return {
      condition: options.condition,
      call: options.call,
      requests: [...fake.requests],
      refunds: [...fake.refunds],
      timedOut,
      exitCode,
      waitMs: Date.now() - started,
      outcome: parseOutcome(stdout),
      stderrTail: scrub(stderr.slice(-500)),
    };
  } finally {
    await fake.close();
  }
}

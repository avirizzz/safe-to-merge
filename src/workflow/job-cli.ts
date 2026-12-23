import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createPublisher } from "../agents/github.ts";
import { createOmegaAsk } from "../agents/omega-agents.ts";
import { createTirionRunner, readNightConfig } from "../agents/tirion-runner.ts";
import { assertNoRealRazorpayKeys } from "../drills/safety.ts";
import { defaultTargetDir } from "../drills/run-drill.ts";
import { runDir } from "./event-log.ts";
import { runRefundJob } from "./refund-job.ts";

const TARGET_REPO = "avirizzz/payzorray-target";
const SONAR_NAMES = ["SONAR_TOKEN", "SONAR_ORG", "SONAR_PROJECT_KEY"];

// The settings come from .env. Their values are never printed; empty ones stop the run by name.
process.loadEnvFile(".env");
const env = process.env;
const emptySonar = SONAR_NAMES.filter((name) => (env[name] ?? "").trim() === "");
if (emptySonar.length > 0) throw new Error(`Refusing to start: these settings are empty: ${emptySonar.join(", ")}`);
assertNoRealRazorpayKeys(env);
const night = readNightConfig(env);

const runsDir = "runs";
const stateDir = "state";
// The real run writes to a folder of its own, such as 2026-12-23-trial1, apart from test runs.
const folder = runDir(runsDir, process.argv[2] ?? "");
const runId = folder.slice(runsDir.length + 1);

const state = await runRefundJob({
  runId,
  runsDir,
  stateDir,
  targetDir: defaultTargetDir,
  worktree: resolve(".worktrees", "refund"),
  runner: createTirionRunner(night, { resultDir: join(folder, "tirion"), env }),
  ask: createOmegaAsk(env["OMEGA_MODEL"] as string, { stateDir }),
  publisher: createPublisher({ repo: TARGET_REPO, sonar: { projectKey: env["SONAR_PROJECT_KEY"] as string } }),
});

const medic = state.medic;
const usage = medic !== undefined && "usage" in medic ? medic.usage : undefined;
const summary = {
  runId,
  model: night.model,
  findings: state.arsonist?.findings.map((f) => ({ check: f.check, conditions: f.conditions })),
  medic: medic?.status,
  pullRequest: medic !== undefined && "pr" in medic ? medic.pr : undefined,
  fireMarshal: state.marshal,
  merged: state.merged,
  usage,
};
writeFileSync(join(folder, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
console.log(`Job ${runId}: medic ${summary.medic}, fire marshal ${state.marshal?.pass === true ? "passed" : "did not pass"}, merged ${String(state.merged)}`);
if (usage !== undefined) console.log(`Tirion: ${usage.inputTokens} input and ${usage.outputTokens} output tokens, $${usage.costUsd.toFixed(6)}`);

import { join, resolve } from "node:path";
import { createPublisher } from "../agents/github.ts";
import { gitOk } from "../agents/git.ts";
import { createTirionRunner, readNightConfig } from "../agents/tirion-runner.ts";
import { createOmegaAsk } from "../agents/omega-agents.ts";
import { createUpdateProbe } from "../agents/update-probe.ts";
import { defaultTargetDir } from "../drills/run-drill.ts";
import { assertNoRealRazorpayKeys } from "../drills/safety.ts";
import { eventsPath, openEventLog, runDir } from "./event-log.ts";
import { writeReport } from "../report/report.ts";
import { createReporterHook } from "../report/reporter.ts";
import { startGuard } from "./guard.ts";
import { runNight } from "./night.ts";
import { buildQueue, createRunItem } from "./night-items.ts";

const TARGET_REPO = "avirizzz/payzorray-target";
const SONAR_NAMES = ["SONAR_TOKEN", "SONAR_ORG", "SONAR_PROJECT_KEY"];

function flag(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
}

// npm run night -- --run 2026-12-23-shift1 --hours 6
// The same command again resumes the same run, with the deadline it started with.
const run = flag("--run");
const hours = Number(flag("--hours") ?? 6);
if (run === undefined || !(hours > 0)) throw new Error("Usage: npm run night -- --run <date-name, such as 2026-12-23-shift1> --hours <hours>");
const folder = runDir("runs", run);

// The settings come from .env. Their values are never printed; empty ones stop the run by name.
process.loadEnvFile(".env");
const env = process.env;
const empty = SONAR_NAMES.filter((name) => (env[name] ?? "").trim() === "");
if (empty.length > 0) throw new Error(`Refusing to start: these settings are empty: ${empty.join(", ")}`);
assertNoRealRazorpayKeys(env);
const night = readNightConfig(env);
const budgetUsd = Number(env["SHIFT_BUDGET_USD"]);
if (!(budgetUsd > 0)) throw new Error("Refusing to start: SHIFT_BUDGET_USD must be a number above zero");

const runsDir = "runs";
const stateDir = "state";
const targetDir = defaultTargetDir;
const eventLog = openEventLog(eventsPath(runsDir, run));
// The Investigator and the Reporter are Omega agents on OMEGA_MODEL. If the model fails they are skipped.
const ask = createOmegaAsk(env["OMEGA_MODEL"] as string, { stateDir });
const reporter = createReporterHook({ ask, runsDir, log: eventLog });
const runItem = createRunItem({
  run, runsDir, stateDir, targetDir, ask,
  worktreeRoot: resolve(".worktrees"),
  runner: createTirionRunner(night, { resultDir: join(folder, "tirion"), env }),
  publisher: createPublisher({ repo: TARGET_REPO, sonar: { projectKey: env["SONAR_PROJECT_KEY"] as string } }),
  log: eventLog,
  probe: createUpdateProbe({ targetDir, root: resolve(".worktrees") }),
});

// The Guard only logs disk, memory and battery every 30 seconds.
startGuard(join(folder, "guard.log"), { dir: "." });
const pullTarget = async () => void (await gitOk(targetDir, ["pull", "--ff-only"]));
let report: string | undefined;
const state = await runNight(
  { run, hours, budgetUsd, runsDir, stateDir },
  {
    pullTarget, runItem,
    // Code only, so a shift that dies midway still leaves a report built from the results saved so far.
    afterJob: (s) => {
      try {
        report = writeReport(runsDir, s);
      } catch {
        eventLog.append({ agent: "reporter", job: "report", state: "failed", message: "Could not save the HTML report after a job. The saved results are unchanged." });
      }
    },
    buildQueue: async () => (await pullTarget(), buildQueue({ sonarProjectKey: env["SONAR_PROJECT_KEY"] as string, targetDir })),
    afterShift: async (s) => {
      try {
        await reporter(s);
      } catch {
        eventLog.append({ agent: "reporter", job: "report", state: "failed", message: "Could not load the summary. Continuing with the saved results." });
      }
      try {
        report = writeReport(runsDir, s);
      } catch {
        eventLog.append({ agent: "reporter", job: "report", state: "failed", message: "Could not save the HTML report. The dashboard can still build the morning brief from the logs." });
      }
    },
  },
);

const results = Object.values(state.jobs).filter((j) => j.result !== undefined);
console.log(`${run}: ${state.ended ?? "stopped"}. ${results.length} of ${state.queue?.length ?? 0} jobs finished, spent $${state.spentUsd.toFixed(6)} of $${state.budgetUsd}.`);
console.log(`Log: ${join(folder, "shift.log")}. ${report === undefined ? "Use the dashboard for the morning brief." : `Report: ${report}`}`);

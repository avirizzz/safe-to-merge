import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createOmega, createWorkflowCheckpointer, defineWorkflow, FileWorkflowRunStore, inputStep, outputStep, tool, toolStep } from "@future-agi/omega-core";
import type { JsonObject, ToolDefinition } from "@future-agi/omega-core";
import { runArsonist } from "../agents/arsonist.ts";
import { runFireMarshal } from "../agents/fire-marshal.ts";
import type { Verdict } from "../agents/fire-marshal.ts";
import { runMedic } from "../agents/medic.ts";
import type { MedicOutcome } from "../agents/medic.ts";
import type { Publisher } from "../agents/publisher.ts";
import { fixPrompt, jobConditions, jobFindings, prBody, REFUND_JOB, testPrompt } from "../agents/refund-job.ts";
import type { TirionRunner } from "../agents/tirion-runner.ts";
import type { GroupedFinding } from "../drills/checks.ts";
import { eventsPath, openEventLog, runDir } from "./event-log.ts";

export interface RefundJobDeps {
  // The run folder is runs/<runId>. A trial or shift names its own, apart from test runs.
  runId: string;
  runsDir: string;
  stateDir: string;
  targetDir: string;
  worktree: string;
  runner: TirionRunner;
  publisher: Publisher;
  // Fixed per job, so a restart resumes this job's saved progress.
  threadId?: string;
}

// What each step hands to the next one.
export interface JobState {
  arsonist?: { findings: GroupedFinding[] };
  medic?: MedicOutcome | { status: "nothing_to_fix" };
  marshal?: Verdict | { pass: false; skipped: true };
  merged?: boolean;
}

const asJson = (value: unknown): JsonObject => JSON.parse(JSON.stringify(value)) as JsonObject;
// A tool step receives the previous tool's result wrapped; its own result is in `content`.
const stateOf = (input: JsonObject): JobState => ((input["content"] ?? {}) as JobState);

function buildTools(deps: RefundJobDeps, log: ReturnType<typeof openEventLog>) {
  const schema = { type: "object", properties: {}, additionalProperties: true };
  const define = (name: string, description: string, run: (state: JobState) => Promise<JobState>): ToolDefinition =>
    tool({ name, description, inputSchema: schema, mutating: true, execute: async (input) => asJson(await run(stateOf(input))) });

  const arsonist = define("arsonist_run", "Run the refund drills on the untouched target", async () => {
    const report = await runArsonist({ date: deps.runId, runsDir: deps.runsDir, targetDir: deps.targetDir, log });
    return { arsonist: { findings: report.findings } };
  });

  const medic = define("medic_run", "Tirion writes a failing test, then the fix, and opens the pull request", async (state) => {
    const found = jobFindings(state.arsonist?.findings ?? []);
    if (found.length === 0) return { ...state, medic: { status: "nothing_to_fix" } };
    const outcome = await runMedic(
      {
        ...REFUND_JOB,
        sourceDir: deps.targetDir,
        worktree: deps.worktree,
        testPrompt: testPrompt(),
        fixPrompt,
        prBody: (commits) => prBody({ runId: deps.runId, findings: found, commits }),
      },
      { runner: deps.runner, log, publisher: deps.publisher },
    );
    return { ...state, medic: outcome };
  });

  const marshal = define("fire_marshal_run", "Prove the fix with code, then wait for the SonarQube gate", async (state) => {
    const medicOutcome = state.medic;
    const before = state.arsonist?.findings ?? [];
    if (medicOutcome === undefined || medicOutcome.status !== "fixed" || !("pr" in medicOutcome) || medicOutcome.pr === undefined) return { ...state, marshal: { pass: false, skipped: true } };
    const verdict = await runFireMarshal(
      { ...REFUND_JOB, jobChecks: REFUND_JOB.checks, worktree: medicOutcome.worktree, baseSha: medicOutcome.baseSha, baselineTests: medicOutcome.baselineTests, prNumber: medicOutcome.pr.number, conditions: jobConditions(before), before },
      {
        log,
        publisher: deps.publisher,
        redrill: async (conditions, worktree) => (await runArsonist({ date: deps.runId, runsDir: deps.runsDir, targetDir: worktree, conditions, phase: "after", log })).findings,
      },
    );
    return { ...state, marshal: verdict };
  });

  const merge = define("merge_pr", "Merge the pull request, only after the Fire Marshal passed it", async (state) => {
    const medicOutcome = state.medic;
    const verdict = state.marshal;
    if (verdict?.pass !== true || !("headSha" in verdict) || medicOutcome === undefined || !("pr" in medicOutcome) || medicOutcome.pr === undefined) return { ...state, merged: false };
    await deps.publisher.merge(medicOutcome.pr.number, verdict.headSha);
    log.append({ agent: "fire-marshal", job: REFUND_JOB.job, state: "done", message: "Merged after the quality gate passed", evidence: [{ kind: "pr", label: "merged pull request", ref: medicOutcome.pr.url }, { kind: "commit", label: "merged commit", ref: verdict.headSha }] });
    return { ...state, merged: true };
  });

  return { arsonist, medic, marshal, merge };
}

export async function runRefundJob(deps: RefundJobDeps): Promise<JobState> {
  // Omega keeps a key file in its home; a private one inside the ignored state folder keeps it off the user's home.
  process.env["OMEGA_HOME"] ??= resolve(deps.stateDir, "omega-home");
  mkdirSync(process.env["OMEGA_HOME"], { recursive: true });
  const log = openEventLog(eventsPath(deps.runsDir, deps.runId));
  const tools = buildTools(deps, log);
  const workflow = defineWorkflow({
    name: "refund job",
    steps: [inputStep(), toolStep("arsonist", tools.arsonist), toolStep("medic", tools.medic), toolStep("fire_marshal", tools.marshal), toolStep("merge", tools.merge), outputStep()],
  });
  const app = createOmega({ tools: Object.values(tools) });
  // The checkpointer is what skips finished steps on a restart; onCheckpoint alone does not.
  const checkpointer = createWorkflowCheckpointer({ store: new FileWorkflowRunStore(join(runDir(deps.stateDir, deps.runId), "progress.json")) });
  const run = await app.runWorkflow(workflow, { job: REFUND_JOB.job, runId: deps.runId }, { threadId: deps.threadId ?? `${REFUND_JOB.job}-job`, checkpointer });
  const failed = run.steps.find((s) => s.status === "failed");
  if (run.status !== "succeeded") throw new Error(`The job ${run.status}${failed === undefined ? "" : ` at step ${failed.nodeId}: ${JSON.stringify(failed.output ?? run.output).slice(0, 300)}`}`);
  return stateOf(run.output as JsonObject);
}

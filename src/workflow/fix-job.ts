import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createOmega, createWorkflowCheckpointer, defineWorkflow, FileWorkflowRunStore, inputStep, outputStep, tool, toolStep } from "@future-agi/omega-core";
import type { JsonObject, ToolDefinition } from "@future-agi/omega-core";
import { runArsonist } from "../agents/arsonist.ts";
import type { FixJobSpec } from "../agents/fix-spec.ts";
import { runFireMarshal } from "../agents/fire-marshal.ts";
import type { Verdict } from "../agents/fire-marshal.ts";
import { runMedic } from "../agents/medic.ts";
import type { MedicOutcome } from "../agents/medic.ts";
import type { Publisher } from "../agents/publisher.ts";
import type { TirionRunner } from "../agents/tirion-runner.ts";
import type { GroupedFinding } from "../drills/checks.ts";
import { eventsPath, openEventLog, runDir } from "./event-log.ts";
import type { EventLog } from "./event-log.ts";

export interface FixJobDeps {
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
  // One log per run, shared by every job so ids stay in order.
  log?: EventLog;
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
export const stateOf = (input: JsonObject): JobState => (input["content"] ?? {}) as JobState;

function buildTools(spec: FixJobSpec, deps: FixJobDeps, log: EventLog) {
  const schema = { type: "object", properties: {}, additionalProperties: true };
  const define = (name: string, description: string, run: (state: JobState) => Promise<JobState>): ToolDefinition =>
    tool({ name, description, inputSchema: schema, mutating: true, execute: async (input) => asJson(await run(stateOf(input))) });
  const drill = spec.drill;
  const foundBy = (state: JobState): GroupedFinding[] => (drill === undefined ? [] : (state.arsonist?.findings ?? []).filter((f) => drill.checks.includes(f.check)));

  const arsonist = define(`${spec.job}_arsonist`, "Run the drills on the untouched target", async () => {
    const report = await runArsonist({ date: deps.runId, runsDir: deps.runsDir, targetDir: deps.targetDir, log });
    return { arsonist: { findings: report.findings } };
  });

  const medic = define(`${spec.job}_medic`, "Tirion writes the fix, with a failing test first when the job has one, and opens the pull request", async (state) => {
    const found = foundBy(state);
    if (drill !== undefined && found.length === 0) return { ...state, medic: { status: "nothing_to_fix" } };
    const outcome = await runMedic(
      {
        job: spec.job, branch: spec.branch, sourceFile: spec.sourceFile, requireTest: spec.requireTest,
        sourceDir: deps.targetDir, worktree: deps.worktree,
        testPrompt: spec.testPrompt, fixPrompt: spec.fixPrompt,
        testCommitMessage: spec.testCommitMessage, fixCommitMessage: spec.fixCommitMessage, prTitle: spec.prTitle,
        prBody: (commits) => spec.prBody(commits, { runId: deps.runId, findings: found }),
      },
      { runner: deps.runner, log, publisher: deps.publisher },
    );
    return { ...state, medic: outcome };
  });

  const marshal = define(`${spec.job}_fire_marshal`, "Prove the fix with code, then wait for the SonarQube gate", async (state) => {
    const m = state.medic;
    if (m === undefined || m.status !== "fixed" || !("pr" in m) || m.pr === undefined) return { ...state, marshal: { pass: false, skipped: true } };
    const before = state.arsonist?.findings ?? [];
    const verdict = await runFireMarshal(
      {
        job: spec.job, sourceFile: spec.sourceFile, requireTest: spec.requireTest, worktree: m.worktree, baseSha: m.baseSha,
        baselineTests: m.baselineTests, prNumber: m.pr.number, before,
        jobChecks: drill?.checks ?? [], conditions: drill === undefined ? [] : drill.conditions(foundBy(state)),
      },
      {
        log,
        publisher: deps.publisher,
        redrill: async (conditions, worktree) => (await runArsonist({ date: deps.runId, runsDir: deps.runsDir, targetDir: worktree, conditions, phase: "after", log })).findings,
      },
    );
    return { ...state, marshal: verdict };
  });

  const merge = define(`${spec.job}_merge_pr`, "Merge the pull request, only after the Fire Marshal passed it", async (state) => {
    const m = state.medic;
    const verdict = state.marshal;
    if (verdict?.pass !== true || !("headSha" in verdict) || m === undefined || !("pr" in m) || m.pr === undefined) return { ...state, merged: false };
    await deps.publisher.merge(m.pr.number, verdict.headSha);
    log.append({ agent: "fire-marshal", job: spec.job, state: "done", message: "Merged after the quality gate passed", evidence: [{ kind: "pr", label: "merged pull request", ref: m.pr.url }, { kind: "commit", label: "merged commit", ref: verdict.headSha }] });
    return { ...state, merged: true };
  });

  return { arsonist, medic, marshal, merge };
}

export async function runFixJob(spec: FixJobSpec, deps: FixJobDeps): Promise<JobState> {
  // Omega keeps a key file in its home; a private one inside the ignored state folder keeps it off the user's home.
  process.env["OMEGA_HOME"] ??= resolve(deps.stateDir, "omega-home");
  mkdirSync(process.env["OMEGA_HOME"], { recursive: true });
  const log = deps.log ?? openEventLog(eventsPath(deps.runsDir, deps.runId));
  const tools = buildTools(spec, deps, log);
  const steps = [inputStep(), ...(spec.drill === undefined ? [] : [toolStep("arsonist", tools.arsonist)]), toolStep("medic", tools.medic), toolStep("fire_marshal", tools.marshal), toolStep("merge", tools.merge), outputStep()];
  const workflow = defineWorkflow({ name: `${spec.job} job`, steps });
  const app = createOmega({ tools: Object.values(tools) });
  // The checkpointer is what skips finished steps on a restart; onCheckpoint alone does not.
  const checkpointer = createWorkflowCheckpointer({ store: new FileWorkflowRunStore(join(runDir(deps.stateDir, deps.runId), `${spec.job}.progress.json`)) });
  const run = await app.runWorkflow(workflow, { job: spec.job, runId: deps.runId }, { threadId: deps.threadId ?? `${deps.runId}-${spec.job}`, checkpointer });
  const failed = run.steps.find((s) => s.status === "failed");
  if (run.status !== "succeeded") throw new Error(`The job ${run.status}${failed === undefined ? "" : ` at step ${failed.nodeId}: ${JSON.stringify(failed.output ?? run.output).slice(0, 300)}`}`);
  return stateOf(run.output as JsonObject);
}

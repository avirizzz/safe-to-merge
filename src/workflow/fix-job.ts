import { join } from "node:path";
import { createOmega, createWorkflowCheckpointer, defineWorkflow, FileWorkflowRunStore, inputStep, outputStep, tool, toolStep } from "@future-agi/omega-core";
import type { JsonObject, ToolDefinition } from "@future-agi/omega-core";
import { runArsonist } from "../agents/arsonist.ts";
import type { FixJobSpec } from "../agents/fix-spec.ts";
import { runFireMarshal } from "../agents/fire-marshal.ts";
import type { Verdict } from "../agents/fire-marshal.ts";
import { investigate } from "../agents/investigator.ts";
import type { Investigation } from "../agents/investigator.ts";
import { runMedic } from "../agents/medic.ts";
import type { MedicOutcome } from "../agents/medic.ts";
import { ensureOmegaHome } from "../agents/omega-agents.ts";
import type { AskModel } from "../agents/omega-agents.ts";
import type { Publisher, PullRequest } from "../agents/publisher.ts";
import type { TirionRunner, TirionUsage } from "../agents/tirion-runner.ts";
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
  // The Omega model agent that explains each finding before the Medic starts. Without it the step is left out.
  ask?: AskModel;
  // Fixed per job, so a restart resumes this job's saved progress.
  threadId?: string;
  // One log per run, shared by every job so ids stay in order.
  log?: EventLog;
}

// What each step hands to the next one.
export interface JobState {
  arsonist?: { findings: GroupedFinding[] };
  investigator?: Investigation;
  medic?: MedicOutcome | { status: "nothing_to_fix" };
  marshal?: Verdict | { pass: false; skipped: true };
  // Set when the SonarQube gate failed once: the closed first pull request, and why. `medic` and `marshal` then hold the one new attempt.
  retry?: { branch: string; reason: string; firstPr: PullRequest; firstSha: string; firstUsage: TirionUsage };
  merged?: boolean;
}

const asJson = (value: unknown): JsonObject => JSON.parse(JSON.stringify(value)) as JsonObject;
// A tool step receives the previous tool's result wrapped; its own result is in `content`.
export const stateOf = (input: JsonObject): JobState => (input["content"] ?? {}) as JobState;

type Fixed = MedicOutcome & { pr: PullRequest };
function fixedOutcome(m: JobState["medic"]): Fixed | undefined {
  if (m === undefined || m.status !== "fixed" || !("pr" in m) || m.pr === undefined) return undefined;
  return { ...m, pr: m.pr };
}

function buildTools(spec: FixJobSpec, deps: FixJobDeps, log: EventLog) {
  const schema = { type: "object", properties: {}, additionalProperties: true };
  const define = (name: string, description: string, run: (state: JobState) => Promise<JobState>): ToolDefinition =>
    tool({ name, description, inputSchema: schema, mutating: true, execute: async (input) => asJson(await run(stateOf(input))) });
  const drill = spec.drill;
  const foundBy = (state: JobState): GroupedFinding[] => (drill === undefined ? [] : (state.arsonist?.findings ?? []).filter((f) => drill.checks.includes(f.check)));
  const notesFor = (state: JobState): string => (state.investigator?.notes ? `\n\nNotes from the Investigator, who read the evidence first. Check them against the code before relying on them:\n${state.investigator.notes}` : "");

  const arsonist = define(`${spec.job}_arsonist`, "Run the drills on the untouched target", async () => {
    const report = await runArsonist({ date: deps.runId, runsDir: deps.runsDir, targetDir: deps.targetDir, log });
    return { arsonist: { findings: report.findings } };
  });

  const ask = deps.ask;
  const investigator = define(`${spec.job}_investigator`, "An Omega model agent explains each finding and names the line, before the Medic starts", async (state) => {
    const findings = drill === undefined ? (spec.reported ?? []) : foundBy(state).map((f) => ({ title: f.title, detail: `${f.detail} Shown under: ${f.conditions.join(", ")}.` }));
    if (ask === undefined || findings.length === 0) return state;
    return { ...state, investigator: await investigate({ ask, log, job: spec.job, sourceFile: spec.sourceFile, targetDir: deps.targetDir, ...(spec.focus === undefined ? {} : { focus: spec.focus }), findings }) };
  });

  // One Medic attempt on its own branch. A retry adds what SonarQube said about the first one.
  const attemptFix = (state: JobState, found: GroupedFinding[], attempt: { branch: string; feedback?: string }): Promise<MedicOutcome> => {
    const notes = notesFor(state);
    const feedback = attempt.feedback === undefined ? "" : `\n\n${attempt.feedback}`;
    return runMedic(
      {
        job: spec.job, branch: attempt.branch, sourceFile: spec.sourceFile, requireTest: spec.requireTest,
        sourceDir: deps.targetDir, worktree: deps.worktree,
        testPrompt: spec.testPrompt === "" ? "" : `${spec.testPrompt}${notes}`,
        fixPrompt: (testFiles) => `${spec.fixPrompt(testFiles)}${notes}${feedback}`,
        testCommitMessage: spec.testCommitMessage, fixCommitMessage: spec.fixCommitMessage, prTitle: spec.prTitle,
        prBody: (commits) => spec.prBody(commits, { runId: deps.runId, findings: found }),
      },
      { runner: deps.runner, log, publisher: deps.publisher },
    );
  };

  const checkFix = (state: JobState, m: Fixed): Promise<Verdict> =>
    runFireMarshal(
      {
        job: spec.job, sourceFile: spec.sourceFile, requireTest: spec.requireTest, worktree: m.worktree, baseSha: m.baseSha,
        baselineTests: m.baselineTests, prNumber: m.pr.number, before: state.arsonist?.findings ?? [],
        jobChecks: drill?.checks ?? [], conditions: drill === undefined ? [] : drill.conditions(foundBy(state)),
      },
      {
        log,
        publisher: deps.publisher,
        redrill: async (conditions, worktree) => (await runArsonist({ date: deps.runId, runsDir: deps.runsDir, targetDir: worktree, conditions, phase: "after", log })).findings,
      },
    );

  const medic = define(`${spec.job}_medic`, "Tirion writes the fix, with a failing test first when the job has one, and opens the pull request", async (state) => {
    const found = foundBy(state);
    if (drill !== undefined && found.length === 0) return { ...state, medic: { status: "nothing_to_fix" } };
    return { ...state, medic: await attemptFix(state, found, { branch: spec.branch }) };
  });

  const marshal = define(`${spec.job}_fire_marshal`, "Prove the fix with code, then wait for the SonarQube gate", async (state) => {
    const m = fixedOutcome(state.medic);
    return { ...state, marshal: m === undefined ? { pass: false, skipped: true } : await checkFix(state, m) };
  });

  // The Fire Marshal has already closed the failed pull request. One more attempt, on a new branch, with the failed conditions.
  const gateRetry = define(`${spec.job}_gate_retry`, "After a failed SonarQube gate, give Tirion the failed conditions for one more attempt", async (state) => {
    const first = state.marshal;
    const m = fixedOutcome(state.medic);
    // A timeout says nothing about the code, so only a gate that ran and failed earns a second attempt.
    if (m === undefined || first === undefined || !("headSha" in first) || first.gate?.status !== "ERROR") return state;
    const issues = first.gate.issues === undefined ? "" : `\nOpen SonarQube issues on that pull request:\n${first.gate.issues.map((i) => `- ${i}`).join("\n")}`;
    const feedback = `The first attempt at this job was closed because the SonarQube quality gate failed on commit ${first.headSha.slice(0, 7)}.\nFailed conditions: ${first.gate.detail}.${issues}\nMake the change again from the current code so the gate passes, and keep every other rule above.`;
    const branch = `${spec.branch}-retry`;
    log.append({ agent: "fire-marshal", job: spec.job, state: "working", message: `The SonarQube gate failed (${first.gate.detail}) and the pull request is closed. Making one more attempt on branch ${branch}`, file: spec.sourceFile, evidence: [{ kind: "sonar", label: "failed quality gate", ref: first.gate.url ?? "" }, { kind: "commit", label: "rejected commit", ref: first.headSha }] });
    const outcome = await attemptFix(state, foundBy(state), { branch, feedback });
    const next: JobState = { ...state, medic: outcome, retry: { branch, reason: first.gate.detail, firstPr: m.pr, firstSha: first.headSha, firstUsage: m.usage } };
    const again = fixedOutcome(outcome);
    next.marshal = again === undefined ? { pass: false, skipped: true } : await checkFix(next, again);
    if (!next.marshal.pass) {
      const why = "rejected" in next.marshal ? next.marshal.rejected.join("; ") : (outcome.reason ?? "the second attempt made no fix");
      log.append({ agent: "fire-marshal", job: spec.job, state: "parked", message: `Needs a human: the second attempt failed too (${why})`, file: spec.sourceFile });
    }
    return next;
  });

  const merge = define(`${spec.job}_merge_pr`, "Merge the pull request, only after the Fire Marshal passed it", async (state) => {
    const m = fixedOutcome(state.medic);
    const verdict = state.marshal;
    if (verdict?.pass !== true || !("headSha" in verdict) || m === undefined) return { ...state, merged: false };
    await deps.publisher.merge(m.pr.number, verdict.headSha);
    log.append({ agent: "fire-marshal", job: spec.job, state: "done", message: "Merged after the quality gate passed", evidence: [{ kind: "pr", label: "merged pull request", ref: m.pr.url }, { kind: "commit", label: "merged commit", ref: verdict.headSha }] });
    return { ...state, merged: true };
  });

  return { arsonist, investigator, medic, marshal, gateRetry, merge };
}

export async function runFixJob(spec: FixJobSpec, deps: FixJobDeps): Promise<JobState> {
  ensureOmegaHome(deps.stateDir);
  const log = deps.log ?? openEventLog(eventsPath(deps.runsDir, deps.runId));
  const tools = buildTools(spec, deps, log);
  const steps = [
    inputStep(),
    ...(spec.drill === undefined ? [] : [toolStep("arsonist", tools.arsonist)]),
    ...(deps.ask === undefined ? [] : [toolStep("investigator", tools.investigator)]),
    toolStep("medic", tools.medic), toolStep("fire_marshal", tools.marshal), toolStep("gate_retry", tools.gateRetry), toolStep("merge", tools.merge),
    outputStep(),
  ];
  const workflow = defineWorkflow({ name: `${spec.job} job`, steps });
  const app = createOmega({ tools: Object.values(tools) });
  // The checkpointer is what skips finished steps on a restart; onCheckpoint alone does not.
  const checkpointer = createWorkflowCheckpointer({ store: new FileWorkflowRunStore(join(runDir(deps.stateDir, deps.runId), `${spec.job}.progress.json`)) });
  const run = await app.runWorkflow(workflow, { job: spec.job, runId: deps.runId }, { threadId: deps.threadId ?? `${deps.runId}-${spec.job}`, checkpointer });
  const failed = run.steps.find((s) => s.status === "failed");
  if (run.status !== "succeeded") throw new Error(`The job ${run.status}${failed === undefined ? "" : ` at step ${failed.nodeId}: ${JSON.stringify(failed.output ?? run.output).slice(0, 300)}`}`);
  return stateOf(run.output as JsonObject);
}

import { join } from "node:path";
import { createOmega, createWorkflowCheckpointer, defineWorkflow, FileWorkflowRunStore, inputStep, outputStep, tool, toolStep } from "@future-agi/omega-core";
import type { JsonObject, ToolDefinition } from "@future-agi/omega-core";
import { runArsonist } from "../agents/arsonist.ts";
import type { FixJobSpec } from "../agents/fix-spec.ts";
import { runFireMarshal } from "../agents/fire-marshal.ts";
import type { MarshalDeps, Verdict } from "../agents/fire-marshal.ts";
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
import { mergeWithIntent } from "./merge-intent.ts";
import type { MergeDecision } from "./merge-intent.ts";

export interface FixJobDeps {
  runId: string;
  runsDir: string;
  stateDir: string;
  targetDir: string;
  worktree: string;
  runner: TirionRunner;
  publisher: Publisher;
  // Omega Investigator. Absent: the step is skipped.
  ask?: AskModel;
  // Fixed per job, so a restart resumes it.
  threadId?: string;
  log?: EventLog;
  verifyBehavior?: MarshalDeps["verifyBehavior"];
}

export interface JobState {
  arsonist?: { findings: GroupedFinding[] };
  investigator?: Investigation;
  medic?: MedicOutcome | { status: "nothing_to_fix" };
  marshal?: Verdict | { pass: false; skipped: true };
  // Set after a failed gate; medic and marshal then hold the retry.
  retry?: { branch: string; reason: string; kind: "sonar" | "behavior"; firstPr: PullRequest; firstSha: string; firstUsage: TirionUsage; firstVerdict: Verdict };
  merged?: boolean;
  mergeDecision?: MergeDecision;
}

const asJson = (value: unknown): JsonObject => JSON.parse(JSON.stringify(value)) as JsonObject;
// A tool step gets the previous result in `content`.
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

  const attemptFix = (state: JobState, found: GroupedFinding[], attempt: { branch: string; feedback?: string }): Promise<MedicOutcome> => {
    const notes = notesFor(state);
    const feedback = attempt.feedback === undefined ? "" : `\n\n${attempt.feedback}`;
    return runMedic(
      {
        job: spec.job, branch: attempt.branch, sourceFile: spec.sourceFile, requireTest: spec.requireTest,
        sourceDir: deps.targetDir, worktree: deps.worktree,
        checkpoint: join(runDir(deps.stateDir, deps.runId), `${spec.job}.${attempt.feedback === undefined ? "first" : "retry"}.medic.json`),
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
        verifyBehavior: spec.behavior?.verify ?? deps.verifyBehavior,
        ...(spec.behavior === undefined ? {} : { behaviorId: spec.behavior.id }),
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

  const gateRetry = define(`${spec.job}_gate_retry`, "Give Tirion one retry after a failed SonarQube gate or required behavior check", async (state) => {
    const first = state.marshal;
    const m = fixedOutcome(state.medic);
    if (m === undefined || first === undefined || !("headSha" in first)) return state;
    const sonar = first.gate?.status === "ERROR" ? first.gate : undefined;
    const behavior = spec.behavior !== undefined && first.behavior?.status === "fail" ? first.behavior : undefined;
    const reason = sonar?.detail ?? behavior?.detail;
    if (reason === undefined) return state;
    const kind = sonar === undefined ? "behavior" : "sonar";
    const check = kind === "sonar" ? "SonarQube quality gate" : "independent behavior check";
    const issues = sonar?.issues === undefined ? "" : `\nOpen SonarQube issues on that pull request:\n${sonar.issues.map((i) => `- ${i}`).join("\n")}`;
    const feedback = `The first attempt was closed because the ${check} failed on commit ${first.headSha.slice(0, 7)}.\nFailed conditions: ${reason}.${issues}\nMake the change again from the current code, satisfy both the behavior checks and the SonarQube gate, and keep every other rule above.`;
    const branch = `${spec.branch}-retry`;
    log.append({ agent: "fire-marshal", job: spec.job, state: "working", message: `The ${check} failed (${reason}) and the pull request is closed. Making one more attempt on branch ${branch}`, file: spec.sourceFile, evidence: [{ kind: "commit", label: "rejected commit", ref: first.headSha }] });
    const outcome = await attemptFix(state, foundBy(state), { branch, feedback });
    const next: JobState = { ...state, medic: outcome, retry: { branch, kind, reason, firstPr: m.pr, firstSha: first.headSha, firstUsage: m.usage, firstVerdict: first } };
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
    const path = join(runDir(deps.stateDir, deps.runId), `${spec.job}.merge-intent.json`);
    const behaviorOK = spec.behavior === undefined || (verdict.behavior?.id === spec.behavior.id && verdict.behavior.status === "pass");
    const mergeDecision: MergeDecision = verdict.gate?.status === "OK" && behaviorOK
      ? await mergeWithIntent(path, deps.publisher, m.pr.number, verdict.headSha)
      : { status: "held", detail: "The checkpoint lacks a passing verdict for every required check; no merge requested" };
    const merged = mergeDecision.status !== "held";
    log.append({ agent: "fire-marshal", job: spec.job, state: merged ? "done" : "parked", message: mergeDecision.status === "confirmed" ? "Merged after the quality gate passed" : mergeDecision.detail, evidence: [{ kind: "pr", label: "pull request", ref: m.pr.url }, { kind: "commit", label: "checked commit", ref: verdict.headSha }] });
    return { ...state, merged, mergeDecision };
  });

  return { arsonist, investigator, medic, marshal, gateRetry, merge };
}

export function prepareFixWorkflow(spec: FixJobSpec, deps: FixJobDeps) {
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
  return { workflow, app: createOmega({ tools: Object.values(tools) }), input: { job: spec.job, runId: deps.runId } };
}

export async function runFixJob(spec: FixJobSpec, deps: FixJobDeps): Promise<JobState> {
  const { app, workflow, input } = prepareFixWorkflow(spec, deps);
  // Needed to skip finished steps on restart.
  const checkpointer = createWorkflowCheckpointer({ store: new FileWorkflowRunStore(join(runDir(deps.stateDir, deps.runId), `${spec.job}.progress.json`)) });
  const run = await app.runWorkflow(workflow, input, { threadId: deps.threadId ?? `${deps.runId}-${spec.job}`, checkpointer });
  const failed = run.steps.find((s) => s.status === "failed");
  if (run.status !== "succeeded") throw new Error(`The job ${run.status}${failed === undefined ? "" : ` at step ${failed.nodeId}: ${JSON.stringify(failed.output ?? run.output).slice(0, 300)}`}`);
  return stateOf(run.output as JsonObject);
}

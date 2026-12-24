import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FixJobSpec } from "../agents/fix-spec.ts";
import { addUsage } from "../agents/tirion-runner.ts";
import type { TirionUsage } from "../agents/tirion-runner.ts";
import type { SonarIssue } from "../agents/sonar-jobs.ts";
import type { UpdateResult } from "../agents/updates.ts";
import type { Condition } from "../drills/fake-razorpay.ts";
import { runDir } from "./event-log.ts";
import type { JobState } from "./fix-job.ts";
import type { MergeDecision } from "./merge-intent.ts";
import type { Verdict } from "../agents/fire-marshal.ts";

export type ItemStatus = "done" | "needs_human" | "rejected" | "nothing_to_fix";

export interface ItemResult {
  status: ItemStatus;
  message: string;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  // The model did not run, as opposed to a bad fix.
  modelFailed: boolean;
}

// One file per job in runs/<run>/results/.
export interface SavedResult {
  id: string;
  kind: "fix" | "update";
  title: string;
  status: ItemStatus;
  message: string;
  usage: { inputTokens: number; outputTokens: number; costUsd: number };
  finishedAt: string;
  fix?: {
    sourceFile: string;
    issue?: SonarIssue;
    findings?: Array<{ check: string; title: string; conditions: Condition[] }>;
    pr?: { number: number; url: string };
    testCommit?: string;
    fixCommit?: string;
    headSha?: string;
    tests?: { tests: number; fail: number };
    gate?: { status: string; url?: string };
    rejected?: string[];
    merged?: boolean;
    behavior?: Verdict["behavior"];
    mergeDecision?: MergeDecision;
    retry?: { branch: string; reason: string; kind?: "sonar" | "behavior"; firstPr: { number: number; url: string }; firstSha?: string; firstGate?: Verdict["gate"]; firstBehavior?: Verdict["behavior"] };
    investigation?: Array<{ title: string; line?: number; explanation: string }>;
  };
  update?: UpdateResult;
}

const NO_USAGE = { inputTokens: 0, outputTokens: 0, costUsd: 0 };

export function fixOutcome(spec: Pick<FixJobSpec, "job" | "sourceFile">, title: string, issue: SonarIssue | undefined, state: JobState, finishedAt: string): { item: ItemResult; saved: SavedResult } {
  const medic = state.medic;
  // All model calls, including both attempts.
  const usage = [medic !== undefined && "usage" in medic ? medic.usage : undefined, state.retry?.firstUsage, state.investigator?.usage].reduce<TirionUsage>((sum, u) => (u === undefined ? sum : addUsage(sum, u)), NO_USAGE);
  const marshal = state.marshal;
  const retry = state.retry;
  const fix: NonNullable<SavedResult["fix"]> = { sourceFile: spec.sourceFile };
  if (retry !== undefined) fix.retry = { branch: retry.branch, reason: retry.reason, kind: retry.kind, firstPr: retry.firstPr, firstSha: retry.firstSha, firstGate: retry.firstVerdict?.gate, firstBehavior: retry.firstVerdict?.behavior };
  if (state.investigator !== undefined && state.investigator.findings.length > 0) fix.investigation = state.investigator.findings;
  if (issue !== undefined) fix.issue = issue;
  if (state.arsonist !== undefined) fix.findings = state.arsonist.findings.map((f) => ({ check: f.check, title: f.title, conditions: f.conditions }));
  let status: ItemStatus;
  let message: string;
  let modelFailed = false;
  if (medic === undefined || medic.status === "nothing_to_fix") {
    status = "nothing_to_fix";
    message = "the Arsonist no longer finds the bug, so there was nothing to fix";
  } else {
    if (medic.pr !== undefined) fix.pr = medic.pr;
    if (medic.testCommit !== undefined) fix.testCommit = medic.testCommit;
    if (medic.fixCommit !== undefined) fix.fixCommit = medic.fixCommit;
    modelFailed = medic.modelFailed === true;
    if (medic.status === "needs_human") {
      status = "needs_human";
      message = retry === undefined ? (medic.reason ?? "the Medic gave up") : `the first attempt failed (${retry.reason}), and the second attempt gave up: ${medic.reason ?? "no reason given"}`;
    } else if (marshal !== undefined && "headSha" in marshal) {
      fix.headSha = marshal.headSha;
      fix.tests = marshal.tests;
      if (marshal.gate !== undefined) fix.gate = marshal.gate.url === undefined ? { status: marshal.gate.status } : { status: marshal.gate.status, url: marshal.gate.url };
      fix.rejected = marshal.rejected;
      fix.behavior = marshal.behavior;
      fix.mergeDecision = state.mergeDecision;
      fix.merged = state.merged === true;
      const merged = marshal.pass && state.merged === true;
      const holding = state.mergeDecision?.status === "held" || marshal.behavior?.status === "unavailable";
      status = merged ? "done" : retry !== undefined || holding ? "needs_human" : "rejected";
      if (merged) message = `fixed, proven by the Fire Marshal and merged after the quality gate${retry === undefined ? "" : " (second attempt)"}`;
      else if (state.mergeDecision?.status === "held") message = state.mergeDecision.detail;
      else if (retry === undefined) message = `the Fire Marshal rejected the fix: ${marshal.rejected.join("; ")}`;
      else message = `the first attempt failed (${retry.reason}) and the second attempt failed too: ${marshal.rejected.join("; ")}`;
    } else {
      status = "needs_human";
      message = "the fix was not checked by the Fire Marshal";
    }
  }
  const item: ItemResult = { status, message, costUsd: usage.costUsd, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, modelFailed };
  return { item, saved: { id: spec.job, kind: "fix", title, status, message, usage, finishedAt, fix } };
}

export function updateOutcome(id: string, result: UpdateResult, finishedAt: string): { item: ItemResult; saved: SavedResult } {
  // "unchecked" is finished, but not "safe".
  const fine = result.verdict === "current" || result.verdict === "safe_checked" || result.verdict === "unchecked";
  const status: ItemStatus = fine ? "done" : "needs_human";
  const message = `${result.lib} ${result.installed} -> ${result.latest}: ${result.summary}`;
  const item: ItemResult = { status, message, costUsd: 0, inputTokens: 0, outputTokens: 0, modelFailed: false };
  return { item, saved: { id, kind: "update", title: `Update ${result.lib}`, status, message, usage: NO_USAGE, finishedAt, update: result } };
}

const safeName = (id: string): string => id.replace(/[^A-Za-z0-9._-]/g, "-");

export function saveResult(runsDir: string, run: string, saved: SavedResult): string {
  const dir = join(runDir(runsDir, run), "results");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${safeName(saved.id)}.json`);
  writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
  return file;
}

export function loadResults(runsDir: string, run: string): SavedResult[] {
  const dir = join(runDir(runsDir, run), "results");
  try {
    return readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as SavedResult);
  } catch {
    return [];
  }
}

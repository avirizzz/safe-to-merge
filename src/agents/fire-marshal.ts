import type { CheckName, GroupedFinding } from "../drills/checks.ts";
import type { Condition } from "../drills/fake-razorpay.ts";
import type { EventLog, Evidence, EventState } from "../workflow/event-log.ts";
import { judgeDiff } from "./diff-rules.ts";
import { gitOk } from "./git.ts";
import type { GateResult, Publisher } from "./publisher.ts";
import { changedFiles, isTestFile, runTests } from "./worktree.ts";

export interface MarshalJob {
  job: string;
  worktree: string;
  baseSha: string;
  sourceFile: string;
  baselineTests: number;
  prNumber: number;
  // false: one fix commit, no new test.
  requireTest?: boolean;
  // Empty: no drills.
  jobChecks?: CheckName[];
  conditions?: Condition[];
  before?: GroupedFinding[];
}

export interface MarshalDeps {
  log: EventLog;
  publisher: Publisher;
  redrill: (conditions: Condition[], worktree: string) => Promise<GroupedFinding[]>;
  verifyBehavior?: (worktree: string) => Promise<{ pass: boolean; detail: string }>;
  behaviorId?: string;
}

export interface Verdict {
  pass: boolean;
  headSha: string;
  rejected: string[];
  after: GroupedFinding[];
  tests: { tests: number; fail: number };
  gate?: GateResult;
  behavior?: { id: string; status: "pass" | "fail" | "unavailable"; detail: string };
}

const pairs = (findings: GroupedFinding[]): string[] => findings.flatMap((f) => f.conditions.map((c) => `${f.check}:${c}`));

export async function runFireMarshal(job: MarshalJob, deps: MarshalDeps): Promise<Verdict> {
  const { log, publisher } = deps;
  const wt = job.worktree;
  const note = (state: EventState, message: string, evidence: Evidence[] = []) => log.append({ agent: "fire-marshal", job: job.job, state, message, file: job.sourceFile, evidence });
  const headSha = (await gitOk(wt, ["rev-parse", "HEAD"])).trim();
  const rejected: string[] = [];
  const verdict: Verdict = { pass: false, headSha, rejected, after: [], tests: { tests: 0, fail: 0 } };
  note("started", `Checking the fix at ${headSha.slice(0, 7)}`);

  if ((await changedFiles(wt)).length > 0) rejected.push("the clone has changes that are not committed");

  const needTest = job.requireTest !== false;
  const commits = (await gitOk(wt, ["log", "--reverse", "--format=%H", `${job.baseSha}..HEAD`])).trim().split("\n").filter(Boolean);
  const files = async (sha: string) => (await gitOk(wt, ["show", "--name-only", "--format=", sha])).trim().split("\n").filter(Boolean);
  const [first, second] = commits;
  if (!needTest) {
    if (commits.length !== 1 || first === undefined) rejected.push(`expected one fix commit, found ${commits.length} commits`);
    else if ((await files(first)).join() !== job.sourceFile) rejected.push(`the fix commit is not only ${job.sourceFile}`);
  } else if (commits.length !== 2 || first === undefined || second === undefined) rejected.push(`expected a test commit then a fix commit, found ${commits.length} commits`);
  else {
    if (!(await files(first)).every(isTestFile)) rejected.push("the first commit is not test-only");
    if ((await files(second)).join() !== job.sourceFile) rejected.push(`the second commit is not only ${job.sourceFile}`);
  }

  const nameStatus = await gitOk(wt, ["diff", "--name-status", job.baseSha, "HEAD"]);
  const patch = await gitOk(wt, ["diff", "-U0", job.baseSha, "HEAD"]);
  rejected.push(...judgeDiff({ nameStatus, patch, sourceFile: job.sourceFile, allowNewTests: needTest }));

  const run = await runTests(wt);
  verdict.tests = { tests: run.tests, fail: run.fail };
  if (run.code !== 0 || run.fail > 0) rejected.push(`${run.fail} tests fail`);
  if (needTest && run.tests <= job.baselineTests) rejected.push(`the test count did not grow (${run.tests}, was ${job.baselineTests})`);
  note("working", `Test run: ${run.tests} tests, ${run.fail} failing (was ${job.baselineTests} before the fix)`, [{ kind: "test", label: "full test run on the fix", ref: headSha }]);

  const conditions = job.conditions ?? [];
  if (conditions.length > 0) {
    verdict.after = await deps.redrill(conditions, wt);
    const before = new Set(pairs(job.before ?? []));
    const still = pairs(verdict.after).filter((p) => (job.jobChecks ?? []).some((check) => p.startsWith(`${check}:`)));
    if (still.length > 0) rejected.push(`the bug still shows under: ${still.join(", ")}`);
    const fresh = pairs(verdict.after).filter((p) => !before.has(p));
    if (fresh.length > 0) rejected.push(`new findings appeared: ${fresh.join(", ")}`);
    note("working", `Drills repeated on the fix: ${pairs(verdict.after).length} finding(s) left in ${conditions.length} conditions`);
  }

  if (rejected.length === 0) {
    note("working", "Waiting for the SonarQube quality gate on this exact commit");
    verdict.gate = await publisher.waitForGate({ prNumber: job.prNumber, sha: headSha });
    if (verdict.gate.status !== "OK") rejected.push(`the SonarQube quality gate did not pass: ${verdict.gate.detail}`);
  }

  if (rejected.length === 0 && (deps.verifyBehavior !== undefined || deps.behaviorId !== undefined)) {
    const id = deps.behaviorId ?? "custom";
    try {
      if ((await gitOk(wt, ["rev-parse", "HEAD"])).trim() !== headSha || (await changedFiles(wt)).length > 0) throw new Error("The checked worktree changed");
      const behavior = await deps.verifyBehavior?.(wt);
      if (behavior === undefined) throw new Error("Required behavior check missing");
      verdict.behavior = { id, status: behavior.pass ? "pass" : "fail", detail: behavior.detail };
      if (!behavior.pass) rejected.push(`Independent behavior check failed: ${behavior.detail}`);
      note("working", `Independent behavior check ${behavior.pass ? "passed" : "failed"}: ${behavior.detail}`, [{ kind: "test", label: "independent behavior check", ref: headSha }]);
    } catch {
      const detail = "Independent behavior check did not complete";
      verdict.behavior = { id, status: "unavailable", detail };
      rejected.push(detail);
    }
  }

  verdict.pass = rejected.length === 0;
  if (verdict.pass) {
    await publisher.comment(job.prNumber, `Fire Marshal: passed at ${headSha}. ${run.tests} tests pass. The drills no longer show the bug. ${verdict.gate?.detail ?? ""}`);
    note("done", "The fix is proven: tests pass, the drills are clean and the quality gate passed", [
      { kind: "commit", label: "checked commit", ref: headSha },
      { kind: "sonar", label: "quality gate", ref: verdict.gate?.url ?? "" },
    ]);
  } else {
    await publisher.closePr(job.prNumber, `Fire Marshal rejected this fix:\n${rejected.map((r) => `- ${r}`).join("\n")}`);
    note("failed", `Rejected: ${rejected.join("; ")}`, [{ kind: "commit", label: "rejected commit", ref: headSha }]);
  }
  return verdict;
}

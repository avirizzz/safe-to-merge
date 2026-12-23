import type { EventLog, Evidence, EventState } from "../workflow/event-log.ts";
import { gitOk } from "./git.ts";
import type { Publisher, PullRequest } from "./publisher.ts";
import { addUsage, NO_USAGE } from "./tirion-runner.ts";
import type { TirionRunner, TirionUsage } from "./tirion-runner.ts";
import { changedFiles, isTestFile, prepareWorktree, resetWorktree, runTests } from "./worktree.ts";

export interface MedicJob {
  job: string;
  branch: string;
  sourceDir: string;
  worktree: string;
  // The one source file the fix may change.
  sourceFile: string;
  testPrompt: string;
  fixPrompt: (testFiles: string[]) => string;
  testCommitMessage: string;
  fixCommitMessage: string;
  prTitle: string;
  prBody: (commits: { testCommit: string | undefined; fixCommit: string }) => string;
  // false for jobs with no failing test to write, such as a SonarQube issue: one fix commit only.
  requireTest?: boolean;
}

export interface MedicDeps {
  runner: TirionRunner;
  log: EventLog;
  publisher: Publisher;
}

export interface MedicOutcome {
  status: "fixed" | "needs_human";
  reason?: string;
  branch: string;
  worktree: string;
  baseSha: string;
  baselineTests: number;
  testFiles: string[];
  testCommit?: string;
  fixCommit?: string;
  pr?: PullRequest;
  usage: TirionUsage;
  // The last Tirion run was unusable (timeout, lost connection, refusal): a model failure, not a bad fix.
  modelFailed?: boolean;
}

// The spec: two tries, then "needs a human".
const TRIES = 2;

export async function runMedic(job: MedicJob, deps: MedicDeps): Promise<MedicOutcome> {
  const { runner, log, publisher } = deps;
  const wt = job.worktree;
  let usage = NO_USAGE;
  let modelFailed = false;
  const note = (state: EventState, message: string, evidence: Evidence[] = []) => log.append({ agent: "medic", job: job.job, state, message, file: job.sourceFile, evidence });

  note("started", `Preparing a clean clone on branch ${job.branch}`);
  const baseSha = await prepareWorktree(job.sourceDir, wt, job.branch);
  const baseline = await runTests(wt);
  const outcome: MedicOutcome = { status: "needs_human", branch: job.branch, worktree: wt, baseSha, baselineTests: baseline.tests, testFiles: [], usage };
  const giveUp = (reason: string): MedicOutcome => {
    note("failed", `Needs a human: ${reason}`);
    return { ...outcome, reason, usage, modelFailed };
  };
  if (baseline.code !== 0 || baseline.fail > 0 || baseline.tests === 0) return giveUp(`the target's tests do not pass before any change (${baseline.fail} failing)`);

  // One phase = up to two tries, each from a clean tree. Returns the reason it gave up, if it did.
  async function phase(name: string, prompt: string, verify: () => Promise<string | undefined>): Promise<string | undefined> {
    let reason = "";
    for (let n = 1; n <= TRIES; n += 1) {
      note("working", `Asking Tirion for the ${name} (try ${n} of ${TRIES})`);
      const result = await runner({ worktree: wt, prompt, label: `${job.job}-${name}-${n}` });
      usage = addUsage(usage, result.usage);
      modelFailed = !result.usable;
      note("working", `Tirion used ${result.usage.inputTokens} input and ${result.usage.outputTokens} output tokens, $${result.usage.costUsd.toFixed(6)}`);
      const problem = result.usable ? await verify() : `Tirion did not finish (${result.error ?? `exit ${result.exitCode}`})`;
      if (problem === undefined) return undefined;
      reason = `${name}: ${problem}`;
      note("working", `Try ${n} of the ${name} was rejected: ${problem}`);
      await resetWorktree(wt);
    }
    return reason;
  }

  async function commit(paths: string[], message: string): Promise<string> {
    await gitOk(wt, ["add", "--", ...paths]);
    await gitOk(wt, ["commit", "--quiet", "-m", message]);
    return (await gitOk(wt, ["rev-parse", "HEAD"])).trim();
  }

  const verifyTest = async (): Promise<string | undefined> => {
    const changes = await changedFiles(wt);
    if (changes.length === 0) return "Tirion changed nothing";
    const bad = changes.filter((c) => c.status !== "??" || !isTestFile(c.path));
    if (bad.length > 0) return `the test step may only add test files, but touched ${bad.map((c) => c.path).join(", ")}`;
    const files = changes.map((c) => c.path);
    const run = await runTests(wt, files);
    if (run.tests === 0) return "the new test did not run";
    if (run.code === 0 || run.fail === 0) return "the new test passes, so it does not show the bug";
    outcome.testFiles = files;
    return undefined;
  };

  if (job.requireTest !== false) {
    const testReason = await phase("failing test", job.testPrompt, verifyTest);
    if (testReason !== undefined) return giveUp(testReason);
    outcome.testCommit = await commit(outcome.testFiles, job.testCommitMessage);
    note("working", "The new test fails on the bug, and is committed first", [
      { kind: "commit", label: "failing test", ref: outcome.testCommit },
      ...outcome.testFiles.map((ref): Evidence => ({ kind: "test", label: "fails before the fix", ref })),
    ]);
  }

  const verifyFix = async (): Promise<string | undefined> => {
    const changes = await changedFiles(wt);
    if (changes.length === 0) return "Tirion changed nothing";
    const outside = changes.filter((c) => c.path !== job.sourceFile);
    if (outside.length > 0) return `the fix may only change ${job.sourceFile}, but touched ${outside.map((c) => c.path).join(", ")}`;
    if (outcome.testFiles.length > 0) {
      const own = await runTests(wt, outcome.testFiles);
      if (own.code !== 0 || own.fail > 0 || own.tests === 0) return "the new test still fails";
    }
    const all = await runTests(wt);
    if (all.code !== 0 || all.fail > 0) return `the full test run fails (${all.fail} failing)`;
    return undefined;
  };

  const fixReason = await phase("fix", job.fixPrompt(outcome.testFiles), verifyFix);
  if (fixReason !== undefined) return giveUp(fixReason);
  outcome.fixCommit = await commit([job.sourceFile], job.fixCommitMessage);

  await publisher.push(wt, job.branch);
  outcome.pr = await publisher.openPr({ branch: job.branch, title: job.prTitle, body: job.prBody({ testCommit: outcome.testCommit, fixCommit: outcome.fixCommit }) });
  outcome.status = "fixed";
  note("done", job.requireTest === false ? "The fix passes every test, and the pull request is open" : "The test passes with the fix, and the pull request is open", [
    { kind: "commit", label: "fix", ref: outcome.fixCommit },
    { kind: "pr", label: "fix pull request", ref: outcome.pr.url },
  ]);
  return { ...outcome, usage };
}

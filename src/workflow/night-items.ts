import { existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { AskModel } from "../agents/omega-agents.ts";
import { refundSpec } from "../agents/refund-job.ts";
import type { Publisher } from "../agents/publisher.ts";
import { listSonarIssues, sonarJobId, sonarSpec } from "../agents/sonar-jobs.ts";
import type { SonarIssue } from "../agents/sonar-jobs.ts";
import type { FetchJson } from "../agents/sonar-gate.ts";
import type { TirionRunner } from "../agents/tirion-runner.ts";
import { UPDATE_LIBS } from "../agents/update-probe.ts";
import { runUpdateCheck } from "../agents/updates.ts";
import type { UpdateProbe } from "../agents/updates.ts";
import type { EventLog } from "./event-log.ts";
import { runFixJob } from "./fix-job.ts";
import type { QueueItem } from "./night.ts";
import { fixOutcome, saveResult, updateOutcome } from "./results.ts";
import type { ItemResult } from "./results.ts";

export const updateId = (lib: string): string => `update-${lib.replace(/^@/, "").replace(/[^A-Za-z0-9]+/g, "-")}`;

// New shifts queue only issues returned by SonarQube and library checks; the stand-alone refund drill is not a shift job.
export async function buildQueue(options: { sonarProjectKey: string; targetDir: string; fetchJson?: FetchJson; libs?: string[] }): Promise<QueueItem[]> {
  const issues = await listSonarIssues(options.sonarProjectKey, {
    ...(options.fetchJson === undefined ? {} : { fetchJson: options.fetchJson }),
    exists: (file) => existsSync(join(options.targetDir, file)),
  });
  return [
    ...issues.map((issue): QueueItem => ({ id: sonarJobId(issue), kind: "fix", data: { source: "sonar", issue } })),
    ...(options.libs ?? UPDATE_LIBS).map((lib): QueueItem => ({ id: updateId(lib), kind: "update", data: { lib } })),
  ];
}

export interface ItemEnv {
  run: string;
  runsDir: string;
  stateDir: string;
  targetDir: string;
  worktreeRoot: string;
  runner: TirionRunner;
  publisher: Publisher;
  // The Omega agent that explains findings before the Medic. Absent: no Investigator.
  ask?: AskModel;
  log: EventLog;
  probe: UpdateProbe & { cleanup(lib: string): void };
  now?: () => Date;
}

export function createRunItem(env: ItemEnv): (item: QueueItem) => Promise<ItemResult> {
  const stamp = () => (env.now?.() ?? new Date()).toISOString();
  const fixJob = async (item: QueueItem): Promise<ItemResult> => {
    const issue = item.data["source"] === "sonar" ? (item.data["issue"] as SonarIssue) : undefined;
    const spec = issue === undefined ? refundSpec() : sonarSpec(issue, env.run);
    const title = issue === undefined ? "Refund bug: a refused refund is reported as SUCCESS" : `${issue.rule}: ${issue.message}`;
    const state = await runFixJob(spec, {
      runId: env.run, runsDir: env.runsDir, stateDir: env.stateDir, targetDir: env.targetDir,
      worktree: join(env.worktreeRoot, spec.job), runner: env.runner, publisher: env.publisher, log: env.log,
      threadId: `${env.run}-${spec.job}`,
      ...(env.ask === undefined ? {} : { ask: env.ask }),
    });
    const { item: result, saved } = fixOutcome(spec, title, issue, state, stamp());
    const file = relative(resolve("."), saveResult(env.runsDir, env.run, saved));
    env.log.append({ agent: "shift", job: item.id, state: "done", message: `Saved job result: ${result.status}`, evidence: [{ kind: "test", label: "job result", ref: file }] });
    return result;
  };

  const updateJob = async (item: QueueItem): Promise<ItemResult> => {
    const lib = String(item.data["lib"]);
    env.log.append({ agent: "arsonist", job: item.id, state: "started", message: `Checking ${lib} on the old and the new release with ${env.probe.covered(lib) ? "tests and drills" : "tests only"}` });
    try {
      const { item: result, saved } = updateOutcome(item.id, await runUpdateCheck(lib, env.probe), stamp());
      const file = relative(resolve("."), saveResult(env.runsDir, env.run, saved));
      env.log.append({ agent: "arsonist", job: item.id, state: result.status === "done" ? "done" : "failed", message: result.message, evidence: [{ kind: "test", label: "update check, old and new", ref: file }] });
      return result;
    } finally {
      env.probe.cleanup(lib);
    }
  };

  return (item) => (item.kind === "fix" ? fixJob(item) : updateJob(item));
}

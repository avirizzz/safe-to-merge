import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gitOk } from "../../src/agents/git.ts";
import { createGateWaiter } from "../../src/agents/sonar-gate.ts";
import { sonarSpec } from "../../src/agents/sonar-jobs.ts";
import { NO_USAGE } from "../../src/agents/tirion-runner.ts";
import { prepareFixWorkflow } from "../../src/workflow/fix-job.ts";
import { fakePublisher, fakeRunner, write } from "../helpers/fakes.ts";
import { baseline, rule, sourceFile } from "./ranking.ts";

export type Gate = "OK" | "ERROR" | "stale";

export async function verifyRanking(worktree: string) {
  const { rank } = await import(pathToFileURL(join(worktree, sourceFile)).href) as { rank: (values: number[]) => number[] };
  const input = [3, 20, 1];
  const output = rank(input);
  if (output.join(",") !== "1,3,20") return { pass: false, detail: "ranks must be in numeric order" };
  if (output !== input || input.join(",") !== "1,3,20") return { pass: false, detail: "ranking must sort the caller's array in place" };
  return { pass: true, detail: "numeric order and in-place mutation preserved" };
}

export const ranking = { sourceFile, rule, baseline, verify: verifyRanking, baselineFailure: "ranks must be in numeric order", finding: "The default sort compares strings.", smokeTest: "assert.deepEqual(target.rank([1]), [1]);" };

export async function omegaFixture(root: string, name: string, gates: Gate[], patches: string[], checkBehavior: boolean, sample = ranking) {
  const targetDir = join(root, name, "target");
  const file = sample.sourceFile;
  mkdirSync(targetDir, { recursive: true });
  write(targetDir, file, sample.baseline);
  write(targetDir, "package.json", "{}\n");
  write(targetDir, "test/smoke.test.cjs", `const test = require('node:test');
const assert = require('node:assert/strict');
const target = require('../${file}');
test('basic contract', () => { ${sample.smokeTest} });
`);
  await gitOk(targetDir, ["init", "--quiet", "-b", "main"]);
  await gitOk(targetDir, ["add", "--", file, "package.json", "test/smoke.test.cjs"]);
  await gitOk(targetDir, ["commit", "--quiet", "-m", "test: create isolated behavior fixture"]);
  const baselineCheck = await sample.verify(targetDir);
  if (baselineCheck.pass || baselineCheck.detail !== sample.baselineFailure) throw new Error("The fixture must reproduce the expected production behavior before the patch");

  const remote = fakePublisher();
  const runner = fakeRunner(patches.map((patch) => (worktree) => write(worktree, file, patch)));
  const heads: string[] = [];
  let prs = 0;
  const publisher = {
    ...remote,
    openPr: async ({ branch }: { branch: string }) => {
      remote.calls.push(`open ${branch}`);
      prs += 1;
      return { number: prs, url: `https://github.com/example/target/pull/${prs}` };
    },
    waitForGate: async ({ prNumber, sha }: { prNumber: number; sha: string }) => {
      heads.push(sha);
      const next = gates[prNumber - 1];
      if (next === undefined) throw new Error(`Unexpected analysis request for PR ${prNumber}`);
      remote.calls.push(`gate ${prNumber} ${next}`);
      return createGateWaiter({ projectKey: "demo-fixture", pollMs: 1, timeoutMs: 0, sleep: async () => undefined, fetchJson: async (url) => {
        if (url.includes("/project_pull_requests/list")) return { pullRequests: [{ key: String(prNumber), commit: { sha: next === "stale" ? "0".repeat(40) : sha }, status: { qualityGateStatus: next === "ERROR" ? "ERROR" : "OK" } }] };
        if (url.includes("/qualitygates/project_status")) return { projectStatus: { conditions: [{ status: "ERROR", metricKey: "new_reliability_rating", actualValue: "2" }] } };
        return { issues: [] };
      } })({ prNumber, sha });
    },
    merge: async (number: number, sha: string) => { remote.calls.push(`merge ${number} ${sha}`); },
  };
  const runId = "2026-12-24-demo";
  const spec = sonarSpec({ key: "DemoBehavior1", rule: sample.rule, kind: "bug", severity: "MAJOR", file, line: 1, message: sample.finding }, runId);
  const prepared = prepareFixWorkflow(spec, {
    runId, targetDir, runsDir: join(root, name, "runs"), stateDir: join(root, name, "state"), worktree: join(root, name, "work"), publisher, runner,
    ask: async () => ({ text: JSON.stringify({ findings: [{ title: "Behavior finding", line: 1, explanation: sample.finding }] }), usage: NO_USAGE }),
    ...(checkBehavior ? { verifyBehavior: sample.verify } : {}),
  });
  return { ...prepared, calls: remote.calls, heads, requests: runner.requests, baselineCheck };
}

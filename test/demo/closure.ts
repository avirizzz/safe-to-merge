import { readFileSync } from "node:fs";
import { compareContains, readMergeProof } from "../../src/agents/github.ts";
import { readIssueClosure } from "../../src/agents/sonar-closure.ts";
import type { SavedResult } from "../../src/workflow/results.ts";

const result = process.argv[2] ?? "runs/2026-12-23-shift1/results/sonar-qtzsyqg2t3.json";
const repo = "avirizzz/payzorray-target";
const fix = (JSON.parse(readFileSync(result, "utf8")) as SavedResult).fix;
if (fix?.gate?.status !== "OK" || fix.merged !== true || !fix.headSha || !fix.issue?.key || !fix.pr || !Number.isSafeInteger(fix.pr.number)) {
  throw new Error("Expected a saved merged fix with its exact-head SonarQube gate, PR and original issue key");
}
const pr = fix.pr.number;
const merge = await readMergeProof(repo, pr);
if (merge?.headSha !== fix.headSha) throw new Error("GitHub did not verify that the recorded checked head was merged into main");
const issue = await readIssueClosure({ project: "avirizzz_payzorray-target", issue: fix.issue.key, mergeSha: merge.mergeSha }, {
  containsMerge: (from, to) => compareContains(repo, from, to),
});
console.log(JSON.stringify({ pr, checkedHead: fix.headSha, archivedPrGate: fix.gate.status, ...merge, issueKey: fix.issue.key, issue }, null, 2));
if (issue.status !== "fixed") process.exitCode = 1;

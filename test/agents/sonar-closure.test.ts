import assert from "node:assert/strict";
import { test } from "node:test";
import { readIssueClosure } from "../../src/agents/sonar-closure.ts";

const mergeSha = "a".repeat(40);
const analyzedSha = "b".repeat(40);
const input = { project: "org_repo", issue: "issue-key", mergeSha };
const analysis = { key: "main-1", revision: analyzedSha };
const issue = { key: input.issue, project: input.project, issueStatus: "FIXED" };

const replay = (rows: unknown[], contains = true) => readIssueClosure(input, {
  containsMerge: async (merge, analyzed) => (assert.deepEqual([merge, analyzed], [mergeSha, analyzedSha]), contains),
  fetchJson: async () => rows.shift(),
});
const main = { analyses: [analysis] };

test("confirms a fixed issue only on a stable main analysis containing the merge", async () => {
  const checked = await replay([main, { issues: [issue] }, main]);
  assert.equal(checked.status, "fixed");
  assert.equal(checked.analyzedSha, analyzedSha);
  assert.equal((await replay([main], false)).status, "pending");
  assert.equal((await replay([main, { issues: [issue] }, { analyses: [{ ...analysis, key: "main-2" }] }])).status, "pending");
});

test("keeps an open, accepted, missing or mismatched issue distinct from fixed", async () => {
  const check = async (row: unknown) => (await replay([main, { issues: [row] }, main])).status;
  assert.equal(await check({ ...issue, issueStatus: "OPEN" }), "still_open");
  assert.equal(await check({ ...issue, issueStatus: "ACCEPTED" }), "not_fixed");
  assert.equal(await check({ ...issue, key: "other" }), "unavailable");
  assert.equal(await check({ ...issue, project: "other" }), "unavailable");
  assert.equal((await replay([main, { issues: [] }, main])).status, "unavailable");
  assert.equal(await check({ ...issue, issueStatus: undefined, status: "CLOSED", resolution: "FIXED" }), "fixed");
  assert.equal(await check({ ...issue, issueStatus: undefined, status: "RESOLVED", resolution: "WONTFIX" }), "not_fixed");
});

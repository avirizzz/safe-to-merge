import assert from "node:assert/strict";
import { test } from "node:test";
import { assertPushable, compareContains, createPublisher } from "../../src/agents/github.ts";
import { createGateWaiter, pickGate } from "../../src/agents/sonar-gate.ts";

const SHA = "a".repeat(40);
const row = (key: string, sha: string, status: string) => ({ pullRequests: [{ key, commit: { sha }, status: { qualityGateStatus: status } }] });

test("a gate counts only for the exact commit of that pull request", () => {
  assert.deepEqual(pickGate(row("7", SHA, "OK"), 7, SHA), { state: "done", status: "OK" });
  assert.deepEqual(pickGate(row("7", SHA, "ERROR"), 7, SHA), { state: "done", status: "ERROR" });
  assert.deepEqual(pickGate(row("7", "b".repeat(40), "OK"), 7, SHA), { state: "pending" });
  assert.deepEqual(pickGate(row("8", SHA, "OK"), 7, SHA), { state: "pending" });
  assert.deepEqual(pickGate({ pullRequests: [] }, 7, SHA), { state: "pending" });
  assert.deepEqual(pickGate(undefined, 7, SHA), { state: "pending" });
  assert.deepEqual(pickGate(row("7", SHA, "NONE"), 7, SHA), { state: "pending" });
});

test("waits through a stale analysis until the new commit is analysed", async () => {
  const answers = [row("7", "b".repeat(40), "OK"), { pullRequests: [] }, row("7", SHA, "OK")];
  let polls = 0;
  const slept: number[] = [];
  const wait = createGateWaiter({ projectKey: "proj", fetchJson: async () => answers[polls++], sleep: async (ms) => void slept.push(ms), pollMs: 5 });
  const gate = await wait({ prNumber: 7, sha: SHA });
  assert.equal(gate.status, "OK");
  assert.equal(polls, 3);
  assert.deepEqual(slept, [5, 5]);
  assert.match(gate.url ?? "", /pullRequest=7/);
});

test("names the failed condition when the gate fails", async () => {
  const fetchJson = async (url: string) =>
    url.includes("project_status") ? { projectStatus: { conditions: [{ status: "ERROR", metricKey: "new_security_rating", actualValue: "3" }, { status: "OK", metricKey: "x", actualValue: "1" }] } } : row("7", SHA, "ERROR");
  const gate = await createGateWaiter({ projectKey: "proj", fetchJson, sleep: async () => undefined, pollMs: 5 })({ prNumber: 7, sha: SHA });
  assert.deepEqual([gate.status, gate.detail], ["ERROR", "new_security_rating is 3"]);
});

test("gives up with TIMEOUT, and survives a failing poll", async () => {
  let polls = 0;
  const fetchJson = async () => {
    polls += 1;
    throw new Error("network down");
  };
  const gate = await createGateWaiter({ projectKey: "proj", fetchJson, sleep: async () => undefined, pollMs: 10, timeoutMs: 30 })({ prNumber: 7, sha: SHA });
  assert.equal(gate.status, "TIMEOUT");
  assert.equal(polls, 4);
});

test("never pushes to main, master or an odd branch name", () => {
  for (const bad of ["main", "master", "", "-x", "a..b", "a b", "a;b"]) assert.throws(() => assertPushable(bad), /Refusing to push/, bad);
  assert.doesNotThrow(() => assertPushable("fix/refused-refund"));
});

test("opens a pull request, and reuses one that is already open", async () => {
  const calls: string[][] = [];
  const answers: Record<string, string> = { list: "[]", create: "https://github.com/avirizzz/payzorray-target/pull/9\n" };
  const publisher = createPublisher({ repo: "avirizzz/payzorray-target", sonar: { projectKey: "p" } }, async (args) => (calls.push(args), answers[args[1] ?? ""] ?? ""));
  assert.deepEqual(await publisher.openPr({ branch: "fix/x", title: "t", body: "b" }), { number: 9, url: "https://github.com/avirizzz/payzorray-target/pull/9" });
  assert.deepEqual(calls[1]?.slice(0, 2), ["pr", "create"]);
  assert.equal(calls[1]?.[calls[1].indexOf("--base") + 1], "main");

  answers["list"] = JSON.stringify([{ number: 4, url: "u" }]);
  calls.length = 0;
  assert.deepEqual(await publisher.openPr({ branch: "fix/x", title: "t", body: "b" }), { number: 4, url: "u" });
  assert.equal(calls.length, 1);
});

test("merges pinned to the checked commit and refuses to open a pull request from main", async () => {
  const calls: string[][] = [];
  const publisher = createPublisher({ repo: "o/r", sonar: { projectKey: "p" } }, async (args) => (calls.push(args), ""));
  await publisher.merge(3, SHA);
  assert.deepEqual(calls[0], ["pr", "merge", "3", "--repo", "o/r", "--merge", "--delete-branch", "--match-head-commit", SHA]);
  await assert.rejects(publisher.openPr({ branch: "main", title: "t", body: "b" }), /Refusing to push/);
  await assert.rejects(publisher.push("/nowhere", "main"), /Refusing to push/);
});

test("recovers the immutable head of a GitHub merge, not the current PR ref", async () => {
  const merge = "b".repeat(40);
  const current = "c".repeat(40);
  const replies = [
    { merged: true, base: { ref: "main" }, merge_commit_sha: merge, head: { sha: current } },
    { sha: merge, parents: [{ sha: "d".repeat(40) }, { sha: SHA }] },
    { merged: false, base: { ref: "main" }, merge_commit_sha: merge },
    { merged: true, base: { ref: "main" }, merge_commit_sha: merge },
    { sha: merge, parents: [{ sha: SHA }] },
  ];
  const calls: string[][] = [];
  const publisher = createPublisher({ repo: "o/r", sonar: { projectKey: "p" } }, async (args) => (calls.push(args), JSON.stringify(replies.shift())));
  assert.equal(await publisher.mergedHead(3), SHA);
  assert.equal(await publisher.mergedHead(3), undefined);
  assert.equal(await publisher.mergedHead(3), undefined);
  assert.deepEqual(calls.slice(0, 2), [["api", "repos/o/r/pulls/3"], ["api", `repos/o/r/commits/${merge}`]]);
});

test("verifies that the analysis revision descends from the actual merge", async () => {
  const analyzed = "b".repeat(40);
  const reply = (status: string, sha: string) => async () => JSON.stringify({ status, merge_base_commit: { sha } });
  assert.equal(await compareContains("o/r", SHA, analyzed, reply("ahead", SHA)), true);
  assert.equal(await compareContains("o/r", SHA, analyzed, reply("diverged", SHA)), false);
  assert.equal(await compareContains("o/r", SHA, analyzed, reply("ahead", analyzed)), false);
});

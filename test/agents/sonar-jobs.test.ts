import assert from "node:assert/strict";
import { test } from "node:test";
import { listSonarIssues, parseIssues, sonarJobId, sonarSpec } from "../../src/agents/sonar-jobs.ts";

const P = "proj";
const issues = {
  issues: [
    { key: "A-smell1", rule: "js:S1", type: "CODE_SMELL", severity: "BLOCKER", component: `${P}:src/a.js`, line: 3, message: "smell" },
    { key: "B-vuln01", rule: "jssecurity:S2", type: "VULNERABILITY", severity: "MINOR", component: `${P}:src/b.js`, line: 9, message: "vuln minor" },
    { key: "C-vuln02", rule: "jssecurity:S3", type: "VULNERABILITY", severity: "CRITICAL", component: `${P}:src/c.js`, message: "vuln critical" },
    { key: "D-bug001", rule: "js:S4", type: "BUG", severity: "MAJOR", component: `${P}:src/d.js`, line: 1, message: "bug" },
    { key: "E-front1", rule: "js:S5", type: "VULNERABILITY", severity: "BLOCKER", component: `${P}:frontend-merchant/x.jsx`, line: 1, message: "front" },
    { key: "F-test01", rule: "js:S6", type: "BUG", severity: "MAJOR", component: `${P}:src/__tests__/t.test.js`, line: 1, message: "in a test" },
    { key: "G-doc001", rule: "web:S7", type: "BUG", severity: "MAJOR", component: `${P}:docs/page.html`, line: 1, message: "not source" },
  ],
};
const hotspots = { hotspots: [{ key: "H-hot001", ruleKey: "jssecurity:S8", vulnerabilityProbability: "HIGH", component: `${P}:src/h.js`, line: 5, message: "hotspot" }] };

test("orders security first, then reliability, then maintainability, frontends last", () => {
  const order = parseIssues(P, issues, hotspots).map((i) => i.key);
  assert.deepEqual(order, ["C-vuln02", "B-vuln01", "H-hot001", "D-bug001", "A-smell1", "E-front1"]);
});

test("skips tests, non-source files and issues of other projects", () => {
  const keys = parseIssues(P, { issues: [...issues.issues, { key: "X", rule: "r", type: "BUG", component: "other:src/z.js" }] }, undefined).map((i) => i.key);
  assert.ok(!keys.includes("F-test01") && !keys.includes("G-doc001") && !keys.includes("X"));
});

test("lists issues and hotspots through the public API, dropping files that do not exist", async () => {
  const urls: string[] = [];
  const fetchJson = async (url: string) => (urls.push(url), url.includes("/hotspots/") ? hotspots : issues);
  const list = await listSonarIssues(P, { fetchJson, exists: (file) => file !== "src/b.js" });
  assert.ok(urls[0]?.includes("componentKeys=proj") && urls[1]?.includes("projectKey=proj"));
  assert.ok(!list.some((i) => i.file === "src/b.js"));
  assert.equal(list[0]?.key, "C-vuln02");
});

test("a Sonar job is one source file, one commit, no test, and its commit message is short and lower case", () => {
  const issue = parseIssues(P, issues, undefined)[0];
  assert.ok(issue);
  const spec = sonarSpec(issue, "2026-12-23-shift1");
  assert.equal(spec.requireTest, false);
  assert.equal(spec.sourceFile, "src/c.js");
  assert.equal(spec.job, sonarJobId(issue));
  assert.equal(spec.branch, `fix/${spec.job}-12-23-shift1`);
  assert.equal(spec.drill, undefined);
  assert.match(spec.fixCommitMessage, /^fix: [a-z0-9: ]{1,50}$/);
  assert.match(spec.fixPrompt([]), /Change only src\/c\.js\. Do not edit, add or delete any test/);
  assert.match(spec.prBody({ testCommit: undefined, fixCommit: "abcdef1234" }, { runId: "r", findings: [] }), /abcdef1/);
});

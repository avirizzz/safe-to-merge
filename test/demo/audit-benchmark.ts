import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { gitOk } from "../../src/agents/git.ts";
import { paymentBehavior } from "../../src/agents/order-behavior.ts";
import { loadResults } from "../../src/workflow/results.ts";
import { write } from "../helpers/fakes.ts";

const cases = [
  { job: "sonar-ttto6wpv1v", sha: "bda92894a1f2cb796f8cf6de5b24b44164cf4906", expected: "hold" },
  { job: "sonar-v72qde0lau", sha: "3448f10793497a22de4fc7954645a34bb89acef2", expected: "hold" },
  { job: "sonar-ttto6wpv1u", sha: "85d4a2eeaa92f1d3e5bc309129077644c498a50a", expected: "accept" },
  { job: "sonar-ttto6wpv1x", sha: "67549604c4deeae8dd278eccabf7f90b45b8b12c", expected: "accept" },
] as const;

const target = process.argv[2] ?? "../payzorray-target";
const archive = loadResults("runs", "2026-12-23-shift1");
const scratch = mkdtempSync(`${tmpdir()}/mergesafe-benchmark-`);
try {
  const rows: Array<(typeof cases)[number] & { pr: number; contract: string; archivedDecision: "accept"; decision: "accept" | "hold"; detail: string }> = [];
  for (const candidate of cases) {
    const result = archive.find((row) => row.id === candidate.job)?.fix;
    assert.ok(result?.issue && result.pr && result.headSha === candidate.sha && result.merged === true && result.tests?.fail === 0 && result.gate?.status === "OK", `Missing matching archived decision: ${candidate.job}`);
    const { file, rule } = result.issue;
    const contract = paymentBehavior(file, rule);
    assert.ok(contract, `No trusted contract for ${file} ${rule}`);
    write(scratch, file, await gitOk(target, ["show", `${candidate.sha}:${file}`]));
    const check = await contract.verify(scratch);
    const decision = check.pass ? "accept" : "hold";
    rows.push({ pr: result.pr.number, ...candidate, contract: contract.id, archivedDecision: "accept", decision, detail: check.detail });
  }
  const count = (old: boolean) => ({
    wrongAccepts: rows.filter((row) => row.expected === "hold" && (old || row.decision === "accept")).length,
    wrongHolds: rows.filter((row) => row.expected === "accept" && !old && row.decision === "hold").length,
  });
  const baseline = count(true);
  const withContracts = count(false);
  console.log(JSON.stringify({ scope: "Four selected historical commits, not the full night. Old gate and tests are archive facts, not fresh scans.", baseline, withContracts, rows }, null, 2));
  assert.deepEqual(withContracts, { wrongAccepts: 0, wrongHolds: 0 });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

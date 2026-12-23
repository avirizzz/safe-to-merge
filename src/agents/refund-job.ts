import type { CheckName, GroupedFinding } from "../drills/checks.ts";
import type { Condition } from "../drills/fake-razorpay.ts";
import type { FixJobSpec } from "./fix-spec.ts";

// The first job: the refund bug in the target. The Mapper will produce jobs like this later.
export const REFUND_JOB = {
  job: "refund",
  branch: "fix/refused-refund",
  sourceFile: "src/services/payments/razorpay.js",
  functionName: "refundOneTimePayment",
  testDir: "src/services/payments/__tests__/",
  checks: ["invented_refund", "issued_refund_made_up_id"] as CheckName[],
  testCommitMessage: "test: show refused refund reported as success",
  fixCommitMessage: "fix: report refused refunds",
  prTitle: "fix: report refused refunds",
};

export const jobFindings = (findings: GroupedFinding[]): GroupedFinding[] => findings.filter((f) => REFUND_JOB.checks.includes(f.check));

// The conditions that showed the bug, plus "ok" to prove a real refund still works.
export function jobConditions(findings: GroupedFinding[]): Condition[] {
  return [...new Set<Condition>([...jobFindings(findings).flatMap((f) => f.conditions), "ok"])];
}

const BUG = `${REFUND_JOB.functionName} in ${REFUND_JOB.sourceFile} reports status SUCCESS with a made-up refund id ("rfnd_SIM_...", simulated) when Razorpay refuses or fails the refund. It also reports SUCCESS when Razorpay's reply has no refund id. The right behaviour is to report the failure.`;

export const testPrompt = (): string =>
  `A bug in this Node app: ${BUG}
Add one new test file in ${REFUND_JOB.testDir}, using node:test and node:assert like src/services/commerce/__tests__/webhooks.test.js. It must fail now because of this bug. Replace the Razorpay SDK with a fake: set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to fake values, then put a fake 'razorpay' module in require.cache before requiring ../razorpay. Cover two cases: the SDK refund call throws, and it returns an object without an id.
Change no other file and do not fix the bug. Run your file with node --test and confirm it fails because of the bug.`;

export const fixPrompt = (testFiles: string[]): string =>
  `The new test ${testFiles.join(", ")} fails because of a bug: ${BUG}
Fix it so a failed refund, or a reply without a refund id, returns status FAILED with refundId null and the error text kept, and a real refund still returns SUCCESS with the real id.
Change only ${REFUND_JOB.sourceFile}. Do not edit any test. Run node --test and confirm everything passes.`;

export function refundSpec(): FixJobSpec {
  return {
    job: REFUND_JOB.job,
    branch: REFUND_JOB.branch,
    sourceFile: REFUND_JOB.sourceFile,
    requireTest: true,
    testPrompt: testPrompt(),
    fixPrompt,
    testCommitMessage: REFUND_JOB.testCommitMessage,
    fixCommitMessage: REFUND_JOB.fixCommitMessage,
    prTitle: REFUND_JOB.prTitle,
    prBody: (commits, context) => prBody({ runId: context.runId, findings: context.findings, commits }),
    drill: { checks: REFUND_JOB.checks, conditions: jobConditions },
    focus: { symbol: REFUND_JOB.functionName },
  };
}

export function prBody(input: { runId: string; findings: GroupedFinding[]; commits: { testCommit: string | undefined; fixCommit: string } }): string {
  const shown = input.findings.map((f) => `- ${f.title}. Shown under: ${f.conditions.join(", ")}.`).join("\n");
  return `## What changed
A refused or failed Razorpay refund is now reported as FAILED, not as SUCCESS with a made-up refund id. A reply without a refund id is also a failure.

## Why
The Arsonist (safe-to-merge, run ${input.runId}) found, in the target:
${shown}

## How it was checked
- The failing test came first: ${(input.commits.testCommit ?? "").slice(0, 7)}. The fix is ${input.commits.fixCommit.slice(0, 7)}.
- The Fire Marshal repeats the same conditions on the fix, runs every test, rejects skipped, deleted or weakened tests, and waits for the SonarQube quality gate on the exact commit. Its result is added as a comment.
- The drills before and after are saved in avirizzz/safe-to-merge under runs/${input.runId}/.
- No keys or personal data in the diff.`;
}

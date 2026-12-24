import type { CheckName, GroupedFinding } from "../drills/checks.ts";
import type { Condition } from "../drills/fake-razorpay.ts";
import type { BehaviorCheck } from "./order-behavior.ts";

export interface FixJobSpec {
  job: string;
  branch: string;
  sourceFile: string;
  // false: no failing test first.
  requireTest: boolean;
  testPrompt: string;
  fixPrompt: (testFiles: string[]) => string;
  testCommitMessage: string;
  fixCommitMessage: string;
  prTitle: string;
  prBody: (commits: { testCommit: string | undefined; fixCommit: string }, context: { runId: string; findings: GroupedFinding[] }) => string;
  drill?: { checks: CheckName[]; conditions: (findings: GroupedFinding[]) => Condition[] };
  behavior?: BehaviorCheck;
  focus?: { line?: number; symbol?: string };
  reported?: Array<{ title: string; detail: string }>;
}

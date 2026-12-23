import type { CheckName, GroupedFinding } from "../drills/checks.ts";
import type { Condition } from "../drills/fake-razorpay.ts";

// One job for the Medic and Fire Marshal, with everything that differs between jobs.
export interface FixJobSpec {
  job: string;
  branch: string;
  sourceFile: string;
  // false: one fix commit and no failing test, such as a SonarQube issue.
  requireTest: boolean;
  testPrompt: string;
  fixPrompt: (testFiles: string[]) => string;
  testCommitMessage: string;
  fixCommitMessage: string;
  prTitle: string;
  prBody: (commits: { testCommit: string | undefined; fixCommit: string }, context: { runId: string; findings: GroupedFinding[] }) => string;
  // Present only for bugs the Arsonist can reproduce. Without it the job runs no drills.
  drill?: { checks: CheckName[]; conditions: (findings: GroupedFinding[]) => Condition[] };
  // Where the Investigator looks in the source file: a symbol to find, or the line SonarQube names.
  focus?: { line?: number; symbol?: string };
  // Findings that come from SonarQube rather than from drills. The Investigator reads these.
  reported?: Array<{ title: string; detail: string }>;
}

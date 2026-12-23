import type { snapshot } from "./recording.ts";
import type { LoggedEvent } from "../workflow/event-log.ts";
import { displayText } from "./display.ts";

type View = ReturnType<typeof snapshot>;
type Finding = View["findings"][number];

const refundFindings = [
  ["A refused refund is reported as SUCCESS", "Provider refusal returned SUCCESS", "refundOneTimePayment returned SUCCESS with a refund ID even though the provider issued no refund.", "The failure, connection, and invalid-response checks passed on the merged commit."],
  ["The refund was issued but the app saved", "Lost response saved the wrong refund ID", "The provider issued a refund, but its response was lost. The ID stored by the app did not match the provider’s ID.", "The lost-response check verified that the saved ID matches the provider’s refund ID."],
  ["An outside call is still running after 5 seconds", "Payment call exceeded 5 s", "The provider call was still pending when the check stopped it after 5,005 ms.", ""],
] as const;

export function findingBrief(finding: Finding) {
  const { event, after, proven } = finding;
  const known = event.job === "refunds" ? refundFindings.find(([prefix]) => event.message.startsWith(prefix)) : undefined;
  const outcome = after.length > 0 ? "Fixed" : proven ? "Still open" : "Unproven";
  return {
    title: known?.[1] ?? logAction(event),
    before: known?.[2] ?? (proven ? "See the source and supporting evidence." : "The crew did not log proof."),
    after: outcome === "Fixed" ? (known?.[3] || "The verification passed on the merged commit.") : "No passing rerun was recorded.",
    outcome,
  };
}

const isMerge = (event: LoggedEvent) => event.state === "done" && event.agent === "fire-marshal" && event.evidence.some((p) => p.kind === "pr" && p.label === "merged pull request" && p.ref !== "");
const isGate = (event: LoggedEvent) => event.state === "done" && event.agent === "fire-marshal" && event.evidence.some((p) => p.kind === "sonar" && p.ref !== "");

export function runBrief(view: View) {
  const fixed = view.findings.filter((f) => f.after.length > 0);
  const open = view.findings.filter((f) => f.proven && f.after.length === 0);
  const merge = view.events.findLast(isMerge);
  const check = merge === undefined ? undefined : view.events.findLast((e) => e.id < merge.id && e.job === merge.job && isGate(e));
  const tests = check === undefined ? undefined : view.events.findLast((e) => e.id < check.id && e.job === check.job && e.agent === "fire-marshal" && e.message.startsWith("Test run:"));
  const totals = /^Test run: (\d+) tests, (\d+) failing/.exec(tests?.message ?? "");
  const noun = (number: number, singular: string) => `${number} ${singular}${number === 1 ? "" : "s"}`;
  let headline = "No events recorded yet.";
  if (view.counts.fixes > 0) headline = `${noun(view.counts.fixes, "fix")} merged${open.length === 0 ? "." : `. ${noun(open.length, "finding")} still open.`}`;
  else if (open.length > 0) headline = `${noun(open.length, "finding")} still open. No fix merged.`;
  else if (view.events.length > 0) headline = "No proven findings or merges recorded.";
  return {
    headline, fixed, open, merge, check, tests,
    testSummary: totals === null ? undefined : `${totals[1]} tests, ${totals[2]} failing`,
    needsReview: view.counts.parked > 0 || view.counts.rejected > 0,
  };
}

export function logAction(event: LoggedEvent): string {
  const message = event.message;
  const known = event.job === "refunds" ? refundFindings.find(([prefix]) => message.startsWith(prefix)) : undefined;
  if (known !== undefined) return known[1];
  if (isMerge(event)) return "Merged the PR at the verified commit.";
  if (isGate(event)) return "SonarQube quality gate passed for the checked commit.";
  if (message.startsWith("The new test fails on the bug")) return "Committed a regression test that fails on the original code.";
  if (message.startsWith("The test passes with the fix")) return "Regression test passed with the fix. Opened a PR.";
  const clean = displayText(message);
  return clean.length > 168 ? `${clean.slice(0, 165).trimEnd()}…` : clean;
}

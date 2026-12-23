import type { snapshot } from "./recording.ts";
import type { LoggedEvent } from "../workflow/event-log.ts";

type View = ReturnType<typeof snapshot>;
type Finding = View["findings"][number];

const refundFindings = [
  ["A refused refund is reported as SUCCESS", "Refused refund looked successful", "The fake provider refused the refund. The app still returned success and a made-up refund ID."],
  ["The refund was issued but the app saved", "Refund saved with the wrong ID", "The fake provider issued the refund, but its reply dropped. The app saved a made-up ID."],
  ["An outside call is still running after 5 seconds", "Payment call exceeded five seconds", "The call was still running at the five-second limit."],
] as const;

export function findingBrief(finding: Finding) {
  const { event, after, proven } = finding;
  const known = event.job === "refunds" ? refundFindings.find(([prefix]) => event.message.startsWith(prefix)) : undefined;
  const outcome = after.length > 0 ? "Fixed" : proven ? "Still open" : "Unproven";
  return {
    title: known?.[1] ?? event.message.split(". ")[0] ?? event.message,
    before: known?.[2] ?? (proven ? "The crew logged evidence for this finding." : "The crew did not log proof."),
    after: outcome === "Fixed" ? "The rerun passed. The fix merged." : "No passing rerun was recorded.",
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
  if (isMerge(event)) return "Merged the checked pull request.";
  if (isGate(event)) return "Quality gate passed.";
  if (message.startsWith("The new test fails on the bug")) return "Confirmed the new test failed before the fix.";
  if (message.startsWith("The test passes with the fix")) return "The test passed after the fix. Opened a pull request.";
  if (message.startsWith("Drilling refundOneTimePayment")) return "Started refund drills against the fake provider.";
  return message.length > 132 ? `${message.slice(0, 129).trimEnd()}…` : message;
}

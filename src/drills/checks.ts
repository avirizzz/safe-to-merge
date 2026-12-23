import type { Condition } from "./fake-razorpay.ts";
import type { DrillResult } from "./run-drill.ts";

export type CheckName = "invented_refund" | "issued_refund_made_up_id" | "time_limit";

export interface Finding {
  check: CheckName;
  condition: Condition;
  title: string;
  detail: string;
}

// One bug, every condition that shows it.
export interface GroupedFinding {
  check: CheckName;
  conditions: Condition[];
  title: string;
  detail: string;
}

export const TIME_LIMIT_MS = 5000;

export function groupFindings(findings: Finding[]): GroupedFinding[] {
  const groups = new Map<CheckName, Finding[]>();
  for (const finding of findings) groups.set(finding.check, [...(groups.get(finding.check) ?? []), finding]);
  return [...groups.values()].flatMap((members) => {
    const first = members[0];
    if (first === undefined) return [];
    return [{ check: first.check, conditions: members.map((m) => m.condition), title: first.title, detail: members.map((m) => m.detail).join(" ") }];
  });
}

// A refund the caller reports as SUCCESS must be one the server really issued. Code decides this,
// never a model.
export function checkRefundIsReal(drill: DrillResult): Finding[] {
  const result = drill.outcome?.result as { status?: unknown; refundId?: unknown } | undefined;
  if (drill.outcome?.ok !== true || result?.status !== "SUCCESS") return [];
  const issued = drill.refunds.map((refund) => refund.id);
  if (typeof result.refundId === "string" && issued.includes(result.refundId)) return [];
  // The server made the refund, yet the app kept an id it never gave: the money moved and the record is wrong.
  if (issued.length > 0) {
    return [
      {
        check: "issued_refund_made_up_id",
        condition: drill.condition,
        title: "The refund was issued but the app saved a made-up refund id",
        detail: `Under "${drill.condition}" the server issued ${issued.join(", ")}, but the app reported SUCCESS with refund id ${String(result.refundId)}.`,
      },
    ];
  }
  return [
    {
      check: "invented_refund",
      condition: drill.condition,
      title: "A refused refund is reported as SUCCESS with a made-up refund id",
      detail: `Under "${drill.condition}" the call reported SUCCESS with refund id ${String(result.refundId)}, but the server issued ${issued.length} refund(s).`,
    },
  ];
}

export function checkEndsInTime(drill: DrillResult): Finding[] {
  if (!drill.timedOut) return [];
  return [
    {
      check: "time_limit",
      condition: drill.condition,
      title: "An outside call is still running after 5 seconds",
      detail: `Under "${drill.condition}" the call had not finished after ${drill.waitMs} ms and was killed.`,
    },
  ];
}

export function checkRefundDrill(drill: DrillResult): Finding[] {
  return [...checkRefundIsReal(drill), ...checkEndsInTime(drill)];
}

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { checkRefundDrill, groupFindings } from "../drills/checks.ts";
import type { Finding, GroupedFinding } from "../drills/checks.ts";
import type { Condition } from "../drills/fake-razorpay.ts";
import { defaultTargetDir, runDrill } from "../drills/run-drill.ts";
import type { DrillCall } from "../drills/run-drill.ts";
import { eventsPath, openEventLog, runDir } from "../workflow/event-log.ts";
import type { EventLog, Evidence } from "../workflow/event-log.ts";

const AGENT = "arsonist";
const JOB = "refunds";
const TARGET_FILE = "src/services/payments/razorpay.js";

// The Mapper will produce this list later. For milestone 1 it is one call.
export const REFUND_CALL: DrillCall = { name: "refundOneTimePayment", args: ["pay_abc123", 200, "order_1"] };
export const ALL_CONDITIONS: Condition[] = ["ok", "error", "dead", "garbage", "lost_reply", "hang"];

export interface ArsonistOptions {
  date: string;
  runsDir: string;
  targetDir?: string;
  conditions?: Condition[];
  // Names the saved drills, so the run after a fix does not overwrite the run before it.
  phase?: string;
  // One log per run, so ids stay in order when other agents write to it too.
  log?: EventLog;
  now?: () => Date;
}

export interface ArsonistReport {
  drills: number;
  findings: GroupedFinding[];
  eventsPath: string;
}

function findLine(targetDir: string, pattern: RegExp): number | undefined {
  const lines = readFileSync(join(targetDir, TARGET_FILE), "utf8").split("\n");
  const index = lines.findIndex((line) => pattern.test(line));
  return index < 0 ? undefined : index + 1;
}

export async function runArsonist(options: ArsonistOptions): Promise<ArsonistReport> {
  const targetDir = options.targetDir ?? defaultTargetDir;
  const conditions = options.conditions ?? ALL_CONDITIONS;
  const drillDir = join(runDir(options.runsDir, options.date), "drills");
  mkdirSync(drillDir, { recursive: true });
  const log = options.log ?? openEventLog(eventsPath(options.runsDir, options.date), options.now);
  const line = findLine(targetDir, /async function refundOneTimePayment/);
  const codeEvidence: Evidence = { kind: "code", label: "refundOneTimePayment", ref: line === undefined ? TARGET_FILE : `${TARGET_FILE}:${line}` };
  const location = { file: TARGET_FILE, ...(line === undefined ? {} : { line }) };

  log.append({ agent: AGENT, job: JOB, state: "started", message: `Drilling ${REFUND_CALL.name} under ${conditions.length} conditions` });
  const found: Finding[] = [];
  const saved: Evidence[] = [];
  const drillEvidenceBy = new Map<string, Evidence>();

  for (const condition of conditions) {
    log.append({ agent: AGENT, job: JOB, state: "working", message: `Running condition ${condition}`, ...location });
    const drill = await runDrill({ condition, call: REFUND_CALL, targetDir });
    const file = join(drillDir, `${options.phase === undefined ? "" : `${options.phase}-`}refund-${condition}.json`);
    writeFileSync(file, `${JSON.stringify(drill, null, 2)}\n`);
    const drillEvidence: Evidence = { kind: "drill", label: `refund drill, ${condition}`, ref: relative(resolve("."), file) };
    saved.push(drillEvidence);
    drillEvidenceBy.set(condition, drillEvidence);

    const here = checkRefundDrill(drill);
    found.push(...here);
    if (here.length === 0) {
      log.append({ agent: AGENT, job: JOB, state: "done", message: `Condition ${condition}: no findings`, ...location, evidence: [drillEvidence] });
    }
  }

  const findings = groupFindings(found);
  for (const finding of findings) {
    const proof = finding.conditions.flatMap((c) => drillEvidenceBy.get(c) ?? []);
    log.append({ agent: AGENT, job: JOB, state: "failed", message: `${finding.title}. Shown under: ${finding.conditions.join(", ")}. ${finding.detail}`, ...location, evidence: [...proof, codeEvidence] });
  }

  log.append({ agent: AGENT, job: JOB, state: "done", message: `Finished: ${findings.length} finding(s) in ${conditions.length} drills`, evidence: saved });
  return { drills: conditions.length, findings, eventsPath: log.path };
}

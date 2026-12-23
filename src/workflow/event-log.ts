import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type EventState = "started" | "working" | "done" | "failed" | "parked";
export type EvidenceKind = "code" | "test" | "commit" | "pr" | "sonar" | "drill";

export interface Evidence {
  kind: EvidenceKind;
  label: string;
  ref: string;
}

export interface EventInput {
  agent: string;
  job: string;
  state: EventState;
  message: string;
  file?: string;
  line?: number;
  evidence?: Evidence[];
}

export interface LoggedEvent extends EventInput {
  id: number;
  at: string;
  evidence: Evidence[];
}

// Keys, emails and phone numbers must never reach the log, so every free-text field is scrubbed.
const SECRET = /sk-(?:or|ant|proj)-[\w-]{16,}|gh[pousr]_\w{30,}|github_pat_\w{30,}|rzp_(?:live|test)_\w{10,}|AKIA[0-9A-Z]{16}/g;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
// At least 10 digits, so dates such as 2026-12-23 in file paths are left alone.
const PHONE = /(?<!\w)\+?\d(?:[\s-]?\d){9,}(?!\w)/g;

export function scrub(text: string): string {
  return text.replace(SECRET, "[key]").replace(EMAIL, "[email]").replace(PHONE, "[phone]");
}

// A claim without evidence is shown as unproven by the report and dashboard.
export function isProven(event: Pick<LoggedEvent, "evidence">): boolean {
  return event.evidence.length > 0;
}

export function eventsPath(runsDir: string, date: string): string {
  return join(runsDir, date, "events.jsonl");
}

function lastId(path: string): number {
  if (!existsSync(path)) return 0;
  const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
  const last = lines.at(-1);
  return last === undefined ? 0 : (JSON.parse(last) as LoggedEvent).id;
}

export interface EventLog {
  path: string;
  append(input: EventInput): LoggedEvent;
}

export function openEventLog(path: string, now: () => Date = () => new Date()): EventLog {
  mkdirSync(dirname(path), { recursive: true });
  let id = lastId(path);
  return {
    path,
    append(input) {
      id += 1;
      const event: LoggedEvent = {
        id,
        at: now().toISOString(),
        agent: input.agent,
        job: input.job,
        state: input.state,
        message: scrub(input.message),
        ...(input.file === undefined ? {} : { file: input.file }),
        ...(input.line === undefined ? {} : { line: input.line }),
        evidence: (input.evidence ?? []).map((e) => ({ kind: e.kind, label: scrub(e.label), ref: scrub(e.ref) })),
      };
      appendFileSync(path, `${JSON.stringify(event)}\n`);
      return event;
    },
  };
}

export function readEvents(path: string): LoggedEvent[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as LoggedEvent);
}

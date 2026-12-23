import { appendFileSync, existsSync, mkdirSync, readFileSync, truncateSync } from "node:fs";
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
const SECRET =
  /sk-(?:or|ant|proj)-[\w-]{16,}|gsk_[A-Za-z0-9]{20,}|sq[apu]_[A-Za-z0-9]{20,}|gh[pousr]_\w{30,}|github_pat_\w{30,}|rzp_(?:live|test)_\w{10,}|AKIA[0-9A-Z]{16}/g;
// Length limits keep the match linear on long runs of email characters.
const EMAIL = /[\w.+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,8}/g;
// 10 to 15 digits, so dates such as 2026-12-23, long all-digit commit SHAs and ids after a slash
// (runs/20412345678) are left alone.
const PHONE = String.raw`(?<![\w/.-])\+?\d(?:[\s-]?\d){9,14}(?![\w/-]|\.\w)`;
const URL_OR_PHONE = new RegExp(String.raw`https?://[^\s)"']+|${PHONE}`, "g");

// For refs and file paths: they hold URLs, paths and SHAs that a phone match would break, so
// only keys and emails go.
export function scrubRef(text: string): string {
  return text.replace(SECRET, "[key]").replace(EMAIL, "[email]");
}

// For free text: also removes phone numbers, but never inside a URL.
export function scrub(text: string): string {
  return scrubRef(text).replace(URL_OR_PHONE, (match) => (match.startsWith("http") ? match : "[phone]"));
}

// A claim without evidence is shown as unproven by the report and dashboard.
export function isProven(event: Pick<LoggedEvent, "evidence">): boolean {
  return event.evidence.length > 0;
}

// A date, then an optional lower-case name, so a trial or a shift gets its own folder.
const RUN_DATE = /^\d{4}-\d{2}-\d{2}(?:-[a-z0-9]+)*$/;

// The date comes from the command line, so it is checked before it becomes part of a path.
export function runDir(runsDir: string, date: string): string {
  if (!RUN_DATE.test(date)) throw new Error("The run date must look like 2026-12-23 or 2026-12-23-name");
  return join(runsDir, date);
}

export function eventsPath(runsDir: string, date: string): string {
  return join(runDir(runsDir, date), "events.jsonl");
}

interface ParsedLog {
  events: LoggedEvent[];
  // Bytes to keep when the last line is an unfinished write; undefined when nothing is cut.
  cutAt?: number;
  // The last event is complete but its newline was lost.
  missingNewline: boolean;
}

function parseLine(path: string, line: string, number: number): LoggedEvent {
  try {
    return JSON.parse(line) as LoggedEvent;
  } catch {
    throw new Error(`${path}: line ${number} is not valid JSON`);
  }
}

// A kill -9 mid-write can only leave an unterminated last line, so that is the one line that is
// dropped. A broken line anywhere else means the log was damaged some other way.
function parseLog(path: string): ParsedLog {
  if (!existsSync(path)) return { events: [], missingNewline: false };
  const lines = readFileSync(path, "utf8").split("\n");
  const tail = lines.pop() ?? "";
  const events = lines.flatMap((line, i) => (line === "" ? [] : [parseLine(path, line, i + 1)]));
  if (tail === "") return { events, missingNewline: false };
  try {
    return { events: [...events, JSON.parse(tail) as LoggedEvent], missingNewline: true };
  } catch {
    return { events, cutAt: Buffer.byteLength(lines.map((l) => `${l}\n`).join("")), missingNewline: false };
  }
}

function repairAndLastId(path: string): number {
  const parsed = parseLog(path);
  if (parsed.cutAt !== undefined) truncateSync(path, parsed.cutAt);
  if (parsed.missingNewline) appendFileSync(path, "\n");
  return parsed.events.at(-1)?.id ?? 0;
}

export interface EventLog {
  path: string;
  append(input: EventInput): LoggedEvent;
}

export function openEventLog(path: string, now: () => Date = () => new Date()): EventLog {
  mkdirSync(dirname(path), { recursive: true });
  let id = repairAndLastId(path);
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
        ...(input.file === undefined ? {} : { file: scrubRef(input.file) }),
        ...(input.line === undefined ? {} : { line: input.line }),
        evidence: (input.evidence ?? []).map((e) => ({ kind: e.kind, label: scrub(e.label), ref: scrubRef(e.ref) })),
      };
      appendFileSync(path, `${JSON.stringify(event)}\n`);
      return event;
    },
  };
}

export function readEvents(path: string): LoggedEvent[] {
  return parseLog(path).events;
}

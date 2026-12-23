import { isProven } from "../workflow/event-log.ts";
import type { Evidence, LoggedEvent } from "../workflow/event-log.ts";

const QUIET_MS = 5 * 60_000;
const crew = ["arsonist", "medic", "fire-marshal"];
const time = (s: string | undefined): number | null => {
  const ms = Date.parse(s ?? "");
  return Number.isFinite(ms) ? ms : null;
};
const merged = (e: LoggedEvent) => e.agent === "fire-marshal" && e.state === "done" && e.evidence.some((p) => p.kind === "pr" && p.label === "merged pull request" && p.ref !== "");
const rejected = (e: LoggedEvent) => e.agent === "fire-marshal" && e.state === "failed" && e.message.startsWith("Rejected:");
const parked = (e: LoggedEvent) => e.state === "parked";

export function shiftMetadata(log: string, run: string) {
  const restarts: string[] = [];
  const jobs = new Map<string, string>();
  let start: string | undefined;
  let end: string | undefined;
  let deadline: string | undefined;
  let heartbeat: string | undefined;
  let cost: number | null = null;
  for (const line of log.split("\n")) {
    const at = line.slice(0, 24);
    if (time(at) === null || line[24] !== " ") continue;
    const message = line.slice(25);
    if (message.startsWith(`started run ${run}:`) || message.startsWith(`resumed run ${run}:`)) {
      if (message.startsWith("resumed")) restarts.push(at);
      else start ??= at;
      deadline = /deadline (\S+),/.exec(message)?.[1];
      const spent = /spent so far \$(\d+(?:\.\d+)?)/.exec(message)?.[1];
      if (spent !== undefined) cost = Number(spent);
      end = undefined;
      heartbeat = at;
    }
    if (message.startsWith("heartbeat:")) heartbeat = at;
    if (message.startsWith("shift ends:")) end = at;
    const result = /^job (\S+) (done|needs_human|rejected|nothing_to_fix) in \d+s, \d+ input and \d+ output tokens, \$[\d.]+, total \$([\d.]+):/.exec(message);
    if (result?.[1] !== undefined && result[2] !== undefined) {
      jobs.set(result[1], result[2]);
      cost = Number(result[3]);
    }
    const stuck = /^job (\S+) needs a human after two failures$/.exec(message)?.[1];
    if (stuck !== undefined) jobs.set(stuck, "needs_human");
  }
  return { start, end, deadline, heartbeat, restarts, jobs, cost };
}

export function machineSample(log: string) {
  const line = log.trimEnd().split("\n").at(-1) ?? "";
  const at = line.slice(0, 24);
  if (time(at) === null) return null;
  const value = (key: string) => {
    const field = line.split(" ").find((part) => part.startsWith(`${key}=`))?.slice(key.length + 1);
    if (field === undefined || !/^\d+(?:\.\d+)?$/.test(field)) return null;
    return Number(field);
  };
  return { at, disk: value("disk_free_gb"), memory: value("memory_free_percent"), load: value("load_1m"), battery: value("battery_percent"), power: line.endsWith("on_battery=true") ? "Battery" : line.endsWith("on_battery=false") ? "AC power" : null };
}

const proofFor = (e: LoggedEvent) => e.evidence.filter((p) => p.ref.trim() !== "");
const drillBefore = (e: LoggedEvent) => proofFor(e).filter((p) => p.kind === "drill" && /\/refund-[a-z_]+\.json$/.test(p.ref));

export function findingsOf(events: LoggedEvent[]) {
  const started = new Map<string, number>();
  const passed = new Map<string, LoggedEvent>();
  const findings = new Map<string, { event: LoggedEvent; proof: Evidence[]; after: Evidence[]; afterText: string; proven: boolean }>();
  for (const e of events) {
    if (e.agent === "arsonist" && e.state === "failed" && !e.job.startsWith("update-")) {
      const proof = proofFor(e);
      findings.set(`${e.job}:${e.message}`, { event: e, proof, after: [], afterText: "No passing rerun recorded for this finding.", proven: isProven({ evidence: proof }) });
    }
    if (e.agent === "fire-marshal" && e.state === "started") {
      started.set(e.job, e.id);
      passed.delete(e.job);
    }
    if (e.agent === "fire-marshal" && e.state === "done" && e.message.startsWith("The fix is proven:")) passed.set(e.job, e);
    // Legacy refund captures log the drill as `refunds` but the repair as `refund`.
    if (e.job !== "refund" || !merged(e)) continue;
    const verdict = passed.get(e.job);
    const startedAt = started.get(e.job);
    const checked = verdict?.evidence.find((p) => p.kind === "commit" && p.ref !== "");
    if (verdict === undefined || startedAt === undefined || checked === undefined || !proofFor(verdict).some((p) => p.kind === "sonar")) continue;
    if (!e.evidence.some((p) => p.kind === "commit" && p.ref === checked.ref)) continue;
    for (const finding of findings.values()) {
      if (finding.event.job !== "refunds") continue;
      const checks = drillBefore(finding.event);
      if (checks.length === 0) continue;
      const reruns = new Map<string, Evidence>();
      for (const rerun of events) {
        if (rerun.id <= Math.max(startedAt, finding.event.id) || rerun.id >= verdict.id || rerun.agent !== "arsonist" || rerun.job !== "refunds" || rerun.state !== "done" || !rerun.message.endsWith(": no findings")) continue;
        for (const p of rerun.evidence.filter((p) => p.kind === "drill")) reruns.set(p.ref, p);
      }
      const matches = checks.map((p) => reruns.get(p.ref.replace(/\/refund-/, "/after-refund-")));
      if (!matches.every((p) => p !== undefined)) continue;
      finding.after = [...matches, ...proofFor(verdict), ...proofFor(e)];
      finding.afterText = "Passing reruns, quality gate passed, and fix merged.";
    }
  }
  return [...findings.values()];
}

export function snapshot(run: string, mode: "live" | "recording", events: LoggedEvent[], shiftLog: string, guardLog: string, now = Date.now()) {
  const shift = shiftMetadata(shiftLog, run);
  const start = time(shift.start ?? events[0]?.at);
  const lastSeen = time(shift.end ?? events.at(-1)?.at ?? shift.heartbeat);
  const clock = mode === "live" && shift.end === undefined ? now : lastSeen;
  const deadline = time(shift.deadline);
  const latest = new Map<string, LoggedEvent>();
  const jobStarts = new Map<string, string>();
  const locations = new Map<string, string>();
  for (const event of events) {
    if (event.state === "started" || latest.get(event.agent)?.job !== event.job) jobStarts.set(event.agent, event.at);
    latest.set(event.agent, event);
    if (event.file !== undefined) locations.set(`${event.agent}/${event.job}`, `${event.file}${event.line === undefined ? "" : `:${event.line}`}`);
  }
  const findings = findingsOf(events);
  const statuses = [...shift.jobs.values()];
  const uniqueJobs = (predicate: (e: LoggedEvent) => boolean) => new Set(events.filter(predicate).map((e) => e.job)).size;
  const fixes = uniqueJobs(merged);
  const rejections = Math.max(uniqueJobs(rejected), statuses.filter((s) => s === "rejected").length);
  const parks = Math.max(uniqueJobs(parked), statuses.filter((s) => s === "needs_human").length);
  const trialUsage = events.reduce((sum, event) => {
    const usage = event.agent === "medic" && /^Tirion used \d+ input and \d+ output tokens, \$(\d+(?:\.\d+)?)$/.exec(event.message);
    return usage ? (sum ?? 0) + Number(usage[1]) : sum;
  }, null as number | null);
  return {
    run, mode, events, start, clock, findings, restarts: shift.restarts, machine: machineSample(guardLog),
    health: mode === "recording" ? "Saved evidence" : shift.end !== undefined ? "Shift ended" : (time(shift.heartbeat) ?? lastSeen ?? -Infinity) < now - QUIET_MS ? (lastSeen === null ? "Waiting for shift activity" : "No recent heartbeat") : "Following shift logs",
    elapsed: start === null || clock === null ? null : Math.max(0, clock - start),
    remaining: deadline === null || clock === null ? null : shift.end === undefined ? Math.max(0, deadline - clock) : 0,
    counts: { jobs: statuses.length || fixes + rejections + parks || (events.some((e) => e.agent === "arsonist" && e.message.startsWith("Finished:")) ? 1 : 0), bugs: findings.filter((f) => f.proven).length, fixes, rejected: rejections, parked: parks },
    cost: shift.cost ?? trialUsage,
    agents: [...new Set([...crew, ...latest.keys()])].map((name) => {
      const event = latest.get(name);
      const at = time(event?.at);
      const age = at === null || clock === null ? null : Math.max(0, clock - at);
      const state = event === undefined ? "not seen" : mode === "live" && age !== null && age >= QUIET_MS ? "quiet" : event.state;
      const since = time(jobStarts.get(name));
      const until = event?.state === "started" || event?.state === "working" ? clock : at;
      const jobAge = since === null || until === null ? null : Math.max(0, until - since);
      return { name, state, jobAge, event, location: event === undefined ? undefined : locations.get(`${name}/${event.job}`) };
    }),
  };
}

import { esc } from "../report/report.ts";
import { logAction } from "./brief.ts";
import { displayText } from "./display.ts";
import { changeHref } from "./evidence.ts";
import type { snapshot } from "./recording.ts";

type View = ReturnType<typeof snapshot>;
const agentNames = new Map([["arsonist", "Arsonist"], ["investigator", "Investigator"], ["medic", "Medic"], ["fire-marshal", "Fire Marshal"], ["reporter", "Reporter"]]);
export const agentLabel = (name: string) => displayText(agentNames.get(name) ?? name);
const timeLabel = (iso: string) => `<time datetime="${esc(iso)}">${esc(iso.slice(11, 19))} UTC</time>`;

function timer(ms: number | null, direction: "since" | "until", endpoint: number | null) {
  if (ms === null) return `<span class="clock">--:--:--</span>`;
  const s = Math.floor(ms / 1000);
  const text = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, "0")).join(":");
  return `<span class="clock" role="timer"${endpoint === null ? "" : ` data-${direction}="${endpoint}"`}>${text}</span>`;
}

const dateLabel = (ms: number) => {
  const iso = new Date(ms).toISOString();
  return `<time datetime="${iso}">${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC</time>`;
};

function runState(v: View): string {
  const { deadline, heartbeat } = v.shift;
  const lines = [
    v.start === null ? "" : `Started ${dateLabel(v.start)}`,
    heartbeat !== undefined ? `Last heartbeat ${timeLabel(heartbeat)}` : v.lastSeen === null ? "" : `Last activity ${dateLabel(v.lastSeen)}`,
    deadline === null ? "" : `Deadline ${timeLabel(new Date(deadline).toISOString())}`,
  ].filter(Boolean);
  return `<header class="live-header"><div><h1>${v.live ? "Live run" : "Run stalled"}</h1><p class="run-id"><code>${esc(displayText(v.run))}</code>
    <span class="tag ${v.live ? "fixed on-air" : "open"}">${v.live ? "Running" : "Not responding"}</span></p></div>
    <p class="shift-health"><strong>${esc(v.health)}</strong>${lines.map((line) => `<br>${line}`).join("")}</p></header>`;
}

function clocks(v: View): string {
  const { deadline } = v.shift;
  const progress = v.elapsed !== null && v.start !== null && deadline !== null && deadline > v.start
    ? `<progress aria-label="Shift time used" max="${deadline - v.start}" value="${Math.min(v.elapsed, deadline - v.start)}"></progress>` : "";
  return `<div class="shift-clocks"><div><p>Elapsed</p>${timer(v.elapsed, "since", v.start)}</div>
    <div><p>Time left</p>${timer(v.remaining, "until", deadline)}</div>${progress}</div>`;
}

export function shiftHeader(v: View): string {
  const { current, total } = v.shift;
  const heading = current !== undefined && !v.live ? "Last logged job" : "Current job";
  const currentJob = current === undefined ? "<p>No job in progress</p>"
    : `<p><code>${esc(displayText(current.id))}</code> <span>${current.kind === "fix" ? "Fix" : "Update check"}, attempt ${current.attempt}</span></p>`;
  const finished = `${v.counts.jobs}${total === null ? "" : ` / ${total}`} ${v.counts.jobs === 1 && total === null ? "job" : "jobs"} finished`;
  return `${runState(v)}
    <div class="shift-board">${clocks(v)}
    <div class="shift-job"><h2>${heading}</h2>${currentJob}<p>${finished}</p></div></div>`;
}

export function recentActions(v: View): string {
  if (v.events.length === 0) return "<p>Agent actions appear here as they are recorded.</p>";
  return `<ol class="activity-list">${v.events.slice(-5).reverse().map((e) => `<li>${timeLabel(e.at)}<div>
    <a href="#event-${e.id}">${esc(agentLabel(e.agent))} #${e.id}</a><p>${esc(logAction(e))}</p></div></li>`).join("")}</ol><a href="#timeline">View complete run log</a>`;
}

export function codeChanges(v: View): string {
  const changes = new Map<string, { id: number; label: string; type: string }>();
  for (const e of v.events) for (const evidence of e.evidence) {
    const href = changeHref(evidence);
    if (href !== undefined) changes.set(href, { id: e.id, label: evidence.label, type: evidence.kind === "pr" ? "PR diff" : "Commit diff" });
  }
  if (changes.size === 0) return "<p>No commit or pull request has been logged yet. The crew shows source locations as they are recorded.</p>";
  return `<p class="section-note">Logged commits and pull requests. A new commit may not be pushed yet. Uncommitted edits aren’t captured here.</p>
    <ul class="change-list">${[...changes].sort(([, a], [, b]) => b.id - a.id).slice(0, 6).map(([href, change]) => `<li>
    <a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(displayText(change.label))} (${change.type})</a> <a href="#event-${change.id}">#${change.id}</a></li>`).join("")}</ul>`;
}

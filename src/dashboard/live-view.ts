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

export function shiftHeader(v: View): string {
  const { current, deadline, heartbeat, ended, endReason, total } = v.shift;
  const currentJob = current === undefined ? "No job in progress" : `<code>${esc(displayText(current.id))}</code> <span>${current.kind === "fix" ? "Fix" : "Update check"}, attempt ${current.attempt}</span>`;
  const progress = v.elapsed !== null && v.start !== null && deadline !== null && deadline > v.start
    ? `<progress aria-label="Shift time used" max="${deadline - v.start}" value="${Math.min(v.elapsed, deadline - v.start)}"></progress>` : "";
  return `<header class="live-header"><div><h1>Shift console</h1><p class="run-id"><code>${esc(displayText(v.run))}</code>
    <span class="tag${v.health === "Following shift logs" ? " fixed" : v.health === "No recent heartbeat" ? " open" : ""}">Live view</span></p></div>
    <p class="shift-health"><strong>${esc(v.health)}</strong>${heartbeat === undefined ? "" : `<br>Last heartbeat ${timeLabel(heartbeat)}`}${deadline === null ? "" : `<br>Deadline ${timeLabel(new Date(deadline).toISOString())}`}</p></header>
    <div class="shift-board"><div class="shift-clocks"><div><p>Elapsed</p>${timer(v.elapsed, "since", ended ? null : v.start)}</div>
    <div><p>Time left</p>${timer(v.remaining, "until", ended ? null : deadline)}</div>${progress}</div>
    <div class="shift-job"><h2>${current !== undefined && v.health === "No recent heartbeat" ? "Last logged job" : "Current job"}</h2><p>${currentJob}</p><p>${v.counts.jobs}${total === null ? "" : ` / ${total}`} jobs finished</p>
    ${endReason === undefined ? "" : `<p>${esc(displayText(endReason))}</p>`}</div></div>`;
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

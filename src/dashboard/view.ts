import { esc } from "../report/report.ts";
import type { Evidence, LoggedEvent } from "../workflow/event-log.ts";
import { evidenceHref } from "./evidence.ts";
import type { snapshot } from "./recording.ts";

type View = ReturnType<typeof snapshot>;
const unknown = "Not recorded";
const nameOf = (name: string) => ({ arsonist: "Arsonist", medic: "Medic", "fire-marshal": "Fire Marshal" }[name] ?? name);
const utc = (iso: string) => `${esc(iso.slice(11, 19))} UTC`;

function duration(ms: number | null) {
  if (ms === null) return unknown;
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return hours > 0 ? `${hours}h ${minutes}m` : minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

function links(run: string, evidence: Evidence[]): string {
  if (evidence.length === 0) return "";
  return `<ul class="proof">${evidence.map((p) => {
    const href = evidenceHref(run, p);
    const label = esc(p.label);
    const current = (p.kind === "code" || p.kind === "test") && href?.includes("/blob/main/") === true ? " (current source)" : "";
    return `<li>${href === undefined ? `<span>${label}: ${esc(p.ref || unknown)}</span>` : `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}${current}</a>`}</li>`;
  }).join("")}</ul>`;
}

function metric(label: string, value: string | number): string {
  return `<div><dt>${esc(label)}</dt><dd>${esc(String(value))}</dd></div>`;
}

function metrics(v: View) {
  return `<dl class="metrics">${[
    metric("Elapsed", duration(v.elapsed)), metric("Time left", duration(v.remaining)), metric("Jobs finished", v.counts.jobs), metric("Bugs proven", v.counts.bugs),
    metric("Fixes merged", v.counts.fixes), metric("Rejected", v.counts.rejected), metric("Parked", v.counts.parked), metric("Model cost", v.cost === null ? unknown : `$${v.cost.toFixed(6)}`),
  ].join("")}</dl>`;
}

function findings(v: View): string {
  return v.findings.length === 0 ? "<p>No bug findings in the event log yet.</p>" : v.findings.map((f) => {
    const [title, ...detail] = f.event.message.split(". ");
    const outcome = f.after.length > 0 ? "fixed" : f.proven ? "proven" : "unproven";
    return `<article class="finding"><header><h3>${esc(title ?? f.event.message)}</h3><span class="tag ${outcome}">${outcome}</span></header>
<div class="comparison"><div><h4>Before</h4><p>${esc(detail.join(". ") || (f.proven ? "See the logged evidence." : "No evidence recorded."))}</p>${links(v.run, f.proof)}</div>
<div><h4>After</h4><p>${esc(f.afterText)}</p>${links(v.run, f.after)}</div></div></article>`;
  }).join("");
}

function agentCards(v: View): string {
  return v.agents.map((a) => `<article class="agent"><header><h3>${esc(nameOf(a.name))}</h3><span class="tag ${a.state === "done" ? "fixed" : ""}">${esc(a.state)}</span></header>${a.event === undefined ? "<p>No activity recorded.</p>" : `<p>${esc(a.event.message)}</p><dl><div><dt>Job</dt><dd>${esc(a.event.job)}</dd></div><div><dt>Time on job</dt><dd>${duration(a.jobAge)}</dd></div>${a.location === undefined ? "" : `<div><dt>Location</dt><dd><code>${esc(a.location)}</code></dd></div>`}</dl>`}</article>`).join("");
}

function eventRow(run: string, event: LoggedEvent): string {
  return `<li><time datetime="${esc(event.at)}">${utc(event.at)}</time><span class="event-state">${esc(event.state)}</span><div>${esc(event.message)}${links(run, event.evidence)}</div></li>`;
}

function timeline(v: View): string {
  if (v.start === null || v.clock === null) return "<p>No timeline yet. The dashboard reads events as they are written.</p>";
  const start = v.start;
  const length = Math.max(1, v.clock - start);
  const x = (at: string) => Math.max(2, Math.min(798, Math.round(800 * (Date.parse(at) - start) / length)));
  const marks = v.restarts.map((at) => `<line class="restart" x1="${x(at)}" x2="${x(at)}" y1="0" y2="28"/>`).join("");
  const lanes = v.agents.map((a, index) => {
    const events = v.events.filter((e) => e.agent === a.name);
    const ticks = events.map((e) => `<line class="tick${e.state === "failed" ? " miss" : ""}" x1="${x(e.at)}" x2="${x(e.at)}" y1="6" y2="22"/>`).join("");
    return `<div class="lane"><h3>${esc(nameOf(a.name))}</h3><svg aria-hidden="true" viewBox="0 0 800 28" preserveAspectRatio="none"><line class="track" x1="0" x2="800" y1="14" y2="14"/>${ticks}${marks}</svg><span>${events.length} events</span></div>${events.length === 0 ? "" : `<details id="lane-${index}"><summary>Read ${esc(nameOf(a.name))} events</summary><ol>${events.map((e) => eventRow(v.run, e)).join("")}</ol></details>`}`;
  }).join("");
  return `<p class="timeline-key"><span>${utc(new Date(start).toISOString())} to ${utc(new Date(v.clock).toISOString())}</span><span>${v.restarts.length} restarts</span></p>${lanes}${v.restarts.length === 0 ? "" : `<p class="restarts">Restart markers: ${v.restarts.map(utc).join(", ")}</p>`}`;
}

function machine(v: View): string {
  const m = v.machine;
  if (m === null) return "<p>No Guard samples were saved with this run.</p>";
  return `<p>Last Guard sample: <time datetime="${esc(m.at)}">${utc(m.at)}</time></p><dl>${[
    metric("Disk free", m.disk === null ? unknown : `${m.disk} GB`), metric("Memory free", m.memory === null ? unknown : `${m.memory}%`),
    metric("1-minute load", m.load ?? unknown), metric("Battery", m.battery === null ? unknown : `${m.battery}%`), metric("Power", m.power ?? unknown),
  ].join("")}</dl>`;
}

export function dashboardHtml(v: View): string {
  const live = v.mode === "live";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Safe to Merge | Night shift</title>
<link rel="stylesheet" href="/dashboard.css">${live ? '<script src="/live.js" defer></script>' : ""}</head><body>
<header class="mast"><div class="wrap mast-inner"><a href="/" class="wordmark"><svg width="27" height="27" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 4v10a5 5 0 0 0 10 0V8m-5 4 5-5 5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>Safe to Merge</a><nav aria-label="On this page"><a href="#findings">Findings</a><a href="#crew">Crew</a><a href="#timeline">Timeline</a><a href="#machine">Machine</a></nav></div></header>
<div class="run-band"><div class="wrap"><section id="overview" data-refresh><div class="run-heading"><div><h1>${live ? "Night shift monitor" : "Night shift recording"}</h1><p><code>${esc(v.run)}</code></p></div><div class="mode"><span class="tag ${live ? "fixed" : "recorded"}">${live ? "Live view" : "Recording"}</span><span>${esc(v.health)}</span></div></div>${metrics(v)}</section></div></div>
<main class="wrap"><p id="refresh-error" role="status"></p><div class="columns">
<section id="findings" data-refresh><h2>Findings</h2><p class="section-note">Before and after, from the crew’s evidence. The target has 22 planted bugs as well as real ones; the log does not label them.</p>${findings(v)}</section>
<section id="crew" data-refresh><h2>Crew</h2><p class="section-note">Last activity by agent.</p>${agentCards(v)}</section></div>
<section id="timeline" data-refresh><h2>Timeline</h2>${timeline(v)}</section>
<section id="machine" data-refresh><h2>Machine</h2>${machine(v)}</section>
</main><footer class="wrap foot">Read-only dashboard. Closing this page or stopping its server does not affect the crew.</footer></body></html>`;
}

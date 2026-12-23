import { esc } from "../report/report.ts";
import type { Evidence, LoggedEvent } from "../workflow/event-log.ts";
import { evidenceHref } from "./evidence.ts";
import { findingBrief, logAction, runBrief } from "./brief.ts";
import type { snapshot } from "./recording.ts";
import { displayText } from "./display.ts";
import { chatPanel, chatToggle } from "./chat-view.ts";
import type { ChatStatus } from "./chat-view.ts";

type View = ReturnType<typeof snapshot>;
const unknown = "Not recorded";
const agentNames = new Map([["arsonist", "Arsonist"], ["medic", "Medic"], ["fire-marshal", "Fire Marshal"]]);
const nameOf = (name: string) => agentNames.get(name) ?? name;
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
    const label = esc(displayText(p.label));
    const current = (p.kind === "code" || p.kind === "test") && href?.includes("/blob/main/") === true ? " (current source)" : "";
    return `<li>${href === undefined ? `<span>${label}: ${esc(displayText(p.ref || unknown))}</span>` : `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}${current}</a>`}</li>`;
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

function morning(v: View): string {
  const brief = runBrief(v);
  const counts = v.counts;
  const titleList = (items: View["findings"]) => `<ul class="brief-list">${items.slice(0, 5).map((f) => {
    const brief = findingBrief(f);
    return `<li><a href="#finding-${f.event.id}">${esc(brief.title)}</a><p>${esc(brief.outcome === "Fixed" ? brief.after : brief.before)}</p></li>`;
  }).join("")}</ul>`;
  const merges = brief.merge === undefined ? "" : links(v.run, brief.merge.evidence.filter((p) => p.kind === "pr"));
  const checks = brief.check === undefined ? "" : links(v.run, brief.check.evidence);
  const tests = brief.tests === undefined || brief.testSummary === undefined ? "" : `<a href="#event-${brief.tests.id}">${esc(brief.testSummary)}</a>`;
  return `<h1>Morning brief</h1><p class="verdict">${esc(brief.headline)}</p>
    <p class="run-id"><code>${esc(v.run)}</code> <span class="tag">${v.mode === "live" ? esc(v.health) : "Recording"}</span></p>
    <div class="readout"><div><h2>What changed</h2>${brief.fixed.length > 0 ? titleList(brief.fixed) : `<p>${counts.fixes > 0 ? "A fix merged. See the run log for details." : "No fix merged."}</p>`}${merges}</div>
    <div><h2>What still needs work</h2>${brief.open.length > 0 ? titleList(brief.open) : "<p>No proven open findings recorded.</p>"}${brief.needsReview ? `<p>${counts.rejected} rejected, ${counts.parked} parked.</p>` : ""}</div>
    <div><h2>How it was checked</h2>${tests === "" ? "<p>No test total recorded for a merged fix.</p>" : `<p>${tests}</p>`}${checks}</div></div>
    ${metrics(v)}`;
}

function findings(v: View): string {
  if (v.findings.length === 0) return "<p>No bug findings in the event log yet.</p>";
  return v.findings.map((f) => {
    const brief = findingBrief(f);
    const style = brief.outcome === "Fixed" ? "fixed" : brief.outcome === "Still open" ? "open" : "";
    return `<article class="finding" id="finding-${f.event.id}"><header><h3>${esc(brief.title)}</h3><span class="tag ${style}">${brief.outcome}</span></header>
    <div class="comparison"><div><h4>Before</h4><p>${esc(brief.before)}</p></div><div><h4>After</h4><p>${esc(brief.after)}</p></div></div>
    <details id="proof-${f.event.id}"><summary>Source and verification</summary>
    <p><a href="#event-${f.event.id}">Log entry #${f.event.id}</a></p>
    <h4>Before</h4>${links(v.run, f.proof) || "<p>No proof in the log.</p>"}${f.after.length === 0 ? "" : `<h4>After</h4>${links(v.run, f.after)}`}</details></article>`;
  }).join("");
}

function agentCards(v: View): string {
  return v.agents.map((a) => `<article class="agent"><header><h3>${esc(nameOf(a.name))}</h3><span class="tag ${a.state === "done" ? "fixed" : ""}">${esc(a.state)}</span></header>${a.event === undefined ? "<p>No activity recorded.</p>" : `<p><a href="#event-${a.event.id}">${esc(logAction(a.event))}</a></p><dl><div><dt>Job</dt><dd>${esc(a.event.job)}</dd></div><div><dt>Time on job</dt><dd>${duration(a.jobAge)}</dd></div>${a.location === undefined ? "" : `<div><dt>Location</dt><dd><code>${esc(a.location)}</code></dd></div>`}</dl>`}</article>`).join("");
}

function eventRow(run: string, event: LoggedEvent): string {
  const file = event.file === undefined ? "" : `<code class="event-file">${esc(displayText(event.file))}${event.line === undefined ? "" : `:${event.line}`}</code>`;
  return `<tr id="event-${event.id}" tabindex="-1"><td><time datetime="${esc(event.at)}">${esc(event.at.slice(11, 19))}</time><small>#${event.id}</small></td><td>${esc(displayText(nameOf(event.agent)))}<br><code>${esc(displayText(event.job))}</code></td><td><span class="tag${event.state === "failed" ? " open" : ""}">${esc(event.state)}</span></td><td>${esc(logAction(event))}${file}${links(run, event.evidence)}</td></tr>`;
}

function rawEvents(v: View): string {
  const rows = v.events.map((e) => esc(displayText(JSON.stringify(e))));
  return `<details class="raw-log" id="raw-log"><summary>look at the more boring ahh stuff</summary>
    <p>Full event records, oldest first. The dashboard normalizes display wording; the saved log is unchanged.</p>
    <pre tabindex="0" aria-label="Full event records">${rows.join("\n")}</pre></details>`;
}

function timeline(v: View): string {
  if (v.events.length === 0) return "<p>No log entries yet.</p>";
  const entries = [...v.events.map((e) => ({ at: e.at, row: eventRow(v.run, e) })), ...v.restarts.map((at) => ({ at, row: `<tr class="restart"><td>${utc(at)}</td><td colspan="3">Shift restarted</td></tr>` }))];
  entries.sort((a, b) => a.at.localeCompare(b.at));
  return `<div class="log-tools"><p class="section-note">${v.events.length} entries, oldest first.</p>${rawEvents(v)}</div>
    <div class="table-scroll" tabindex="0" role="region" aria-label="Run log table"><table><thead><tr><th scope="col">Time (UTC)</th><th scope="col">Agent / job</th><th scope="col">State</th><th scope="col">What happened</th></tr></thead>
    <tbody>${entries.map((entry) => entry.row).join("")}</tbody></table></div>`;
}

function machine(v: View): string {
  const m = v.machine;
  if (m === null) return "<p>No Guard samples were saved with this run.</p>";
  return `<p>Last Guard sample: <time datetime="${esc(m.at)}">${utc(m.at)}</time></p><dl>${[
    metric("Disk free", m.disk === null ? unknown : `${m.disk} GB`), metric("Memory free", m.memory === null ? unknown : `${m.memory}%`),
    metric("1-minute load", m.load ?? unknown), metric("Battery", m.battery === null ? unknown : `${m.battery}%`), metric("Power", m.power ?? unknown),
  ].join("")}</dl>`;
}

export function dashboardHtml(v: View, chat: ChatStatus = "off"): string {
  const live = v.mode === "live";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Safe to Merge | Night shift</title>
<link rel="stylesheet" href="/dashboard.css">${live ? '<script src="/live.js" defer></script>' : ""}${chat !== "off" ? '<script src="/chat.js" defer></script>' : ""}</head><body>
<header class="mast"><div class="wrap mast-inner"><a href="/" class="wordmark"><span class="mark" aria-hidden="true"></span>Safe to Merge</a><nav aria-label="On this page"><a href="#brief">Morning brief</a><a href="#findings">Findings</a><a href="#timeline">Run log</a><a href="#crew">Crew</a></nav>${chatToggle(chat)}</div></header>
<main class="wrap"><p id="refresh-error" role="status"></p>
<section id="brief" data-refresh>${morning(v)}</section>
<section id="findings" data-refresh><h2>Findings</h2>${findings(v)}</section>
<section id="timeline" data-refresh><h2>Run log</h2>${timeline(v)}</section>
<div class="columns"><section id="crew" data-refresh><h2>Crew</h2>${agentCards(v)}</section>
<section id="machine" data-refresh><h2>Machine</h2>${machine(v)}</section></div>
</main>${chatPanel(chat)}<footer class="wrap foot">This dashboard only reads run data. Closing it does not stop the crew.</footer></body></html>`;
}

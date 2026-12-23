import { esc } from "../report/report.ts";
import type { Evidence, LoggedEvent } from "../workflow/event-log.ts";
import { evidenceHref, sourceHref } from "./evidence.ts";
import { agentLabel, codeChanges, recentActions, shiftHeader } from "./live-view.ts";
import { findingBrief, logAction, runBrief } from "./brief.ts";
import type { snapshot } from "./recording.ts";
import { displayText } from "./display.ts";
import { chatPanel, chatToggle } from "./chat-view.ts";
import type { ChatStatus } from "./chat-view.ts";

type View = ReturnType<typeof snapshot>;
const unknown = "Not recorded";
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
  const title = v.mode === "live" ? "<h2>Morning brief</h2>" : "<h1>Morning brief</h1>";
  return `${title}<p class="verdict">${esc(brief.headline)}</p>
    <p class="run-id"><code>${esc(displayText(v.run))}</code> <span class="tag">${v.mode === "live" ? "Run so far" : "Recording"}</span></p>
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

function fileLink(file: string, event: LoggedEvent) {
  const commit = event.evidence.find((p) => p.kind === "commit" || (p.kind === "test" && /^[a-f0-9]{7,40}$/.test(p.ref)))?.ref;
  const href = sourceHref(file, commit);
  const label = `<code>${esc(displayText(file))}</code>`;
  return href === undefined ? label : `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>${href.includes("/blob/main/") ? " <small>(current source)</small>" : ""}`;
}

function agentCards(v: View): string {
  const agents = v.agents.map((a) => {
    const event = a.event;
    const tag = a.active ? "Active" : a.state === "not seen" ? "Waiting" : a.state;
    return `<article class="agent"><header><h3>${esc(agentLabel(a.name))}</h3><span class="tag${a.active ? " fixed" : ""}">${esc(tag)}</span></header>
    ${event === undefined ? "<p>No activity recorded.</p>" : `<p><a href="#event-${event.id}">${esc(logAction(event))}</a></p><dl><div><dt>${a.active ? "Current job" : "Last job"}</dt><dd><code>${esc(displayText(event.job))}</code></dd></div>
    <div><dt>Time on job</dt><dd>${duration(a.jobAge)}</dd></div>${a.location === undefined ? "" : `<div class="agent-source"><dt>Source location</dt><dd>${fileLink(a.location, event)}</dd></div>`}</dl>`}</article>`;
  });
  if (v.mode === "live") agents.push(`<article class="agent"><header><h3>Guard</h3><span class="tag${v.guardActive ? " fixed" : ""}">${v.guardActive ? "Monitoring" : v.machine === null ? "Waiting" : "Last sample"}</span></header>
    <p>${v.machine === null ? "No host sample recorded." : `Sampled host metrics at ${utc(v.machine.at)}.`}</p><a href="#machine">Machine telemetry</a></article>`);
  return agents.join("");
}

function eventRow(run: string, event: LoggedEvent): string {
  const file = event.file === undefined ? "" : `<span class="event-file">${fileLink(`${event.file}${event.line === undefined ? "" : `:${event.line}`}`, event)}</span>`;
  return `<tr id="event-${event.id}" tabindex="-1"><td><time datetime="${esc(event.at)}">${esc(event.at.slice(11, 19))}</time><small>#${event.id}</small></td><td>${esc(agentLabel(event.agent))}<br><code>${esc(displayText(event.job))}</code></td><td><span class="tag${event.state === "failed" ? " open" : ""}">${esc(event.state)}</span></td><td>${esc(logAction(event))}${file}${links(run, event.evidence)}</td></tr>`;
}

function rawEvents(v: View): string {
  const rows = v.events.map((e) => esc(displayText(JSON.stringify(e))));
  const streams = [["events.jsonl", rows.join("\n")], ["shift.log", esc(displayText(v.shift.log))], ["guard.log", esc(displayText(v.shift.guardLog))]];
  return `<details class="raw-log" id="raw-log"><summary>look at the more boring ahh stuff</summary>
    <p>Full log entries, oldest first. The dashboard normalizes display wording; the saved logs are unchanged.</p>
    ${streams.filter(([, text]) => Boolean(text)).map(([name, text]) => `<h3><code>${name}</code></h3><pre id="log-${name}" data-keep-scroll tabindex="0" aria-label="${name}">${text}</pre>`).join("")}</details>`;
}

function timeline(v: View): string {
  if (v.events.length === 0 && v.shift.log === "" && v.shift.guardLog === "") return "<p>No log entries yet.</p>";
  const entries = [...v.events.map((e) => ({ at: e.at, row: eventRow(v.run, e) })), ...v.restarts.map((at) => ({ at, row: `<tr class="restart"><td>${utc(at)}</td><td colspan="3">Shift restarted</td></tr>` }))];
  entries.sort((a, b) => a.at.localeCompare(b.at));
  return `<div class="log-tools"><p class="section-note">${v.events.length} entries, oldest first.</p>${rawEvents(v)}</div>
    <div class="table-scroll" id="log-table" data-keep-scroll tabindex="0" role="region" aria-label="Run log table"><table><thead><tr><th scope="col">Time (UTC)</th><th scope="col">Agent / job</th><th scope="col">State</th><th scope="col">What happened</th></tr></thead>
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
<header class="mast"><div class="wrap mast-inner"><a href="/" class="wordmark"><span class="mark" aria-hidden="true"></span>Safe to Merge</a><nav aria-label="On this page">${live ? '<a href="#live">Shift console</a><a href="#changes">Code changes</a><a href="#brief">Morning brief</a>' : '<a href="#brief">Morning brief</a><a href="#findings">Findings</a>'}<a href="#timeline">Run log</a><a href="#crew">Crew</a></nav>${chatToggle(chat)}</div></header>
<main class="wrap"><p id="refresh-error" role="status"></p>
${live ? `<section id="live" data-refresh>${shiftHeader(v)}</section>
<section id="crew" data-refresh><h2>Crew</h2><div class="crew-grid">${agentCards(v)}</div></section>
<div class="columns"><section id="activity" data-refresh><h2>Latest activity</h2>${recentActions(v)}</section>
<section id="changes" data-refresh><h2>Code changes</h2>${codeChanges(v)}</section></div>` : ""}
<section id="brief" data-refresh>${morning(v)}</section>
<section id="findings" data-refresh><h2>Findings</h2>${findings(v)}</section>
<section id="timeline" data-refresh><h2>Run log</h2>${timeline(v)}</section>
<div class="columns">${live ? "" : `<section id="crew"><h2>Crew</h2>${agentCards(v)}</section>`}
<section id="machine" data-refresh><h2>Machine</h2>${machine(v)}</section></div>
</main>${chatPanel(chat)}<footer class="wrap foot">This dashboard only reads run data. Closing it does not stop the crew.</footer></body></html>`;
}

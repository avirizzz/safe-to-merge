import { esc } from "../report/report.ts";
import type { Evidence, LoggedEvent } from "../workflow/event-log.ts";
import { evidenceHref, sourceHref } from "./evidence.ts";
import { agentLabel, codeChanges, recentActions, shiftHeader } from "./live-view.ts";
import { findingBrief, logAction, runBrief } from "./brief.ts";
import type { snapshot } from "./recording.ts";
import { displayText } from "./display.ts";
import { chatPanel, chatToggle } from "./chat-view.ts";
import { istClock, istMinute, istTime } from "./clock.ts";
import type { Morning } from "./morning-data.ts";
import { hero } from "./morning-scene.ts";
import { morningBody, needsYou, plural } from "./morning-view.ts";
import type { ChatStatus } from "./chat-view.ts";

type View = ReturnType<typeof snapshot>;
// The two pages can show different runs, so the nav needs both.
export type Site = { page: "live" | "brief"; live: boolean; brief: boolean; morning?: Morning };
const unknown = "Not recorded";
const ist = (iso: string) => esc(istTime(iso));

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
    const target = href?.startsWith("/evidence/") === true ? `${href}?run=${encodeURIComponent(run)}` : href;
    const current = (p.kind === "code" || p.kind === "test") && href?.includes("/blob/main/") === true ? " (current source)" : "";
    return `<li>${href === undefined ? `<span>${label}: ${esc(displayText(p.ref || unknown))}</span>` : `<a href="${esc(target ?? href)}" target="_blank" rel="noopener noreferrer">${label}${current}</a>`}</li>`;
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

function morning(v: View, data: Morning): string {
  const brief = runBrief(v);
  const counts = v.counts;
  const titleList = (items: View["findings"]) => `<ul class="brief-list">${items.slice(0, 5).map((f) => {
    const brief = findingBrief(f);
    return `<li><a href="#finding-${f.event.id}">${esc(brief.title)}</a><p>${esc(brief.outcome === "Fixed" ? brief.after : brief.before)}</p></li>`;
  }).join("")}</ul>`;
  const merges = brief.merge === undefined ? "" : links(v.run, brief.merge.evidence.filter((p) => p.kind === "pr"));
  const checks = brief.check === undefined ? "" : links(v.run, brief.check.evidence);
  const tests = brief.tests === undefined || brief.testSummary === undefined ? "" : `<a href="#event-${brief.tests.id}">${esc(brief.testSummary)}</a>`;
  const review = [
    counts.parked > 0 ? `${counts.parked} ${counts.parked === 1 ? "job needs" : "jobs need"} a human.` : "",
    counts.rejected > 0 ? `${counts.rejected} ${counts.rejected === 1 ? "job" : "jobs"} had a rejected attempt.` : "",
  ].filter(Boolean).join(" ");
  const updates = new Set(v.events.filter((e) => e.agent === "arsonist" && e.job.startsWith("update-") && (e.state === "done" || e.state === "failed")).map((e) => e.job)).size;
  const stuck = needsYou(data.results).length;
  const headline = stuck > 0 ? `${brief.headline} ${plural(stuck, "job needs", "jobs need")} you.` : brief.headline;
  const readout = `${v.shift.endReason === undefined ? "" : `<p>${esc(displayText(v.shift.endReason))}</p>`}
    <div class="readout"><div><h2>What changed</h2>${brief.fixed.length > 0 ? titleList(brief.fixed) : `<p>${counts.fixes > 0 ? `${counts.fixes === 1 ? "A fix" : `${counts.fixes} fixes`} merged. See the run log for details.` : "No fix merged."}</p>`}${merges}${updates === 0 ? "" : `<p>${updates} library update ${updates === 1 ? "check" : "checks"} finished.</p>`}</div>
    <div><h2>What still needs work</h2>${brief.open.length > 0 ? titleList(brief.open) : review === "" ? "<p>No proven open findings recorded.</p>" : ""}${review === "" ? "" : `<p>${review}</p>`}</div>
    <div><h2>How it was checked</h2>${counts.fixes > 1 ? "<p>Each merged fix passed the tests and the SonarQube gate on its exact commit. Latest:</p>" : ""}${tests === "" ? "<p>No test total recorded for a merged fix.</p>" : `<p>${tests}</p>`}${checks}</div></div>
    ${metrics(v)}`;
  return `${hero(v, headline)}${data.results.length > 0 ? morningBody(v, data) : readout}
    <p class="download"><a class="cta" href="/technical-report.pdf" download>Download technical report (PDF)</a> <small>Full run logs, source references, and saved verification evidence.</small></p>
    <details class="full-log" id="full-log"><summary>Open the full run log</summary>${v.findings.length === 0 ? "" : `<section id="findings"><h2>Findings</h2>${findings(v)}</section>`}
    <section id="timeline"><h2>Run log</h2>${timeline(v)}</section><section id="machine"><h2>Machine</h2>${machine(v)}</section></details>`;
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

const ICONS: Record<string, string> = {
  arsonist: '<path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3.2 2-4 .2 1.3.8 2 1.7 2.2C10 8 10.5 5.5 12 3Z"/>',
  investigator: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  medic: '<path d="M9 4h6v5h5v6h-5v5H9v-5H4V9h5Z"/>',
  "fire-marshal": '<path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6Z"/><path d="m9 12 2 2 4-4"/>',
  reporter: '<path d="M6 3h9l4 4v14H6Z"/><path d="M9 12h7M9 16h7M9 8h3"/>',
  guard: '<path d="M2 12h5l2-6 4 12 2-6h7"/>',
};

function crewIcon(name: string): string {
  const known = ICONS[name];
  return `<span class="crew-icon icon-${known === undefined ? "other" : name}" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${known ?? '<circle cx="12" cy="12" r="6"/>'}</svg></span>`;
}

function agentCards(v: View): string {
  const agents = v.agents.map((a) => {
    const event = a.event;
    const tag = a.active ? "Active" : a.state === "not seen" ? "Waiting" : a.state;
    return `<article class="agent${a.active ? " is-active" : ""}">${crewIcon(a.name)}<div class="agent-body"><header><h3>${esc(agentLabel(a.name))}</h3><span class="tag${a.active ? " fixed" : ""}">${esc(tag)}</span></header>
    ${event === undefined ? "<p>No activity recorded.</p>" : `<p><a href="#event-${event.id}">${esc(logAction(event))}</a></p><dl><div><dt>${a.active ? "Current job" : "Last job"}</dt><dd><code>${esc(displayText(event.job))}</code></dd></div>
    <div><dt>Time on job</dt><dd>${duration(a.jobAge)}</dd></div>${a.location === undefined ? "" : `<div class="agent-source"><dt>Source location</dt><dd>${fileLink(a.location, event)}</dd></div>`}</dl>`}</div></article>`;
  });
  if (v.live || v.machine !== null) agents.push(`<article class="agent${v.guardActive ? " is-active" : ""}">${crewIcon("guard")}<div class="agent-body"><header><h3>Guard</h3><span class="tag${v.guardActive ? " fixed" : ""}">${v.guardActive ? "Monitoring" : v.machine === null ? "Waiting" : "Last sample"}</span></header>
    <p>${v.machine === null ? "No host sample recorded." : `Sampled host metrics at ${ist(v.machine.at)}.`}</p><a href="#machine">Machine telemetry</a></div></article>`);
  return agents.join("");
}

function eventRow(run: string, event: LoggedEvent): string {
  const file = event.file === undefined ? "" : `<span class="event-file">${fileLink(`${event.file}${event.line === undefined ? "" : `:${event.line}`}`, event)}</span>`;
  return `<tr id="event-${event.id}" tabindex="-1"><td><time datetime="${esc(event.at)}">${esc(istClock(event.at))}</time><small>#${event.id}</small></td><td>${esc(agentLabel(event.agent))}<br><code>${esc(displayText(event.job))}</code></td><td><span class="tag${event.state === "failed" ? " open" : ""}">${esc(event.state)}</span></td><td>${esc(logAction(event))}${file}${links(run, event.evidence)}</td></tr>`;
}

function rawEvents(v: View): string {
  const rows = v.events.map((e) => esc(displayText(JSON.stringify(e))));
  const streams = [["events.jsonl", rows.join("\n")], ["shift.log", esc(displayText(v.shift.log))], ["guard.log", esc(displayText(v.shift.guardLog))]];
  return `<details class="raw-log" id="raw-log"><summary>Technical logs</summary>
    <p>Full log entries, oldest first. The dashboard normalizes display wording; the saved logs are unchanged.</p>
    ${streams.filter(([, text]) => Boolean(text)).map(([name, text]) => `<h3><code>${name}</code></h3><pre id="log-${name}" data-keep-scroll tabindex="0" aria-label="${name}">${text}</pre>`).join("")}</details>`;
}

function timeline(v: View): string {
  if (v.events.length === 0 && v.shift.log === "" && v.shift.guardLog === "") return "<p>No log entries yet.</p>";
  const entries = [...v.events.map((e) => ({ at: e.at, row: eventRow(v.run, e) })), ...v.restarts.map((at) => ({ at, row: `<tr class="restart"><td>${ist(at)}</td><td colspan="3">Shift restarted</td></tr>` }))];
  entries.sort((a, b) => a.at.localeCompare(b.at));
  return `<div class="log-tools"><p class="section-note">${v.events.length} entries, oldest first.</p>${rawEvents(v)}</div>
    <div class="table-scroll" id="log-table" data-keep-scroll tabindex="0" role="region" aria-label="Run log table"><table><thead><tr><th scope="col">Time (IST)</th><th scope="col">Agent / job</th><th scope="col">State</th><th scope="col">What happened</th></tr></thead>
    <tbody>${entries.map((entry) => entry.row).join("")}</tbody></table></div>`;
}

function machine(v: View): string {
  const m = v.machine;
  if (m === null) return "<p>No Guard samples were saved with this run.</p>";
  return `<p>Last Guard sample: <time datetime="${esc(m.at)}">${ist(m.at)}</time></p><dl>${[
    metric("Disk free", m.disk === null ? unknown : `${m.disk} GB`), metric("Memory free", m.memory === null ? unknown : `${m.memory}%`),
    metric("1-minute load", m.load ?? unknown), metric("Battery", m.battery === null ? unknown : `${m.battery}%`), metric("Power", m.power ?? unknown),
  ].join("")}</dl>`;
}

function lockedBrief(v: View): string {
  const reason = v.run === "" ? "There is no run yet."
    : v.ticking ? 'This run is still going. The brief appears here when it finishes. <a href="/">Watch it live</a>.'
      : "This run has no completion record, so there is no morning brief. The run log and findings are available below.";
  return `<h1>Morning brief</h1>${v.run === "" ? "" : `<p class="run-id"><code>${esc(displayText(v.run))}</code></p>`}<p role="status">${reason}</p>`;
}

const moment = (ms: number | null) => ms === null ? unknown : istMinute(ms);

function lastRun(v: View, site: Site): string {
  const finished = v.shift.ended;
  return `<section class="last-run"><h2>Last saved run</h2>
    <p class="run-id"><code>${esc(displayText(v.run))}</code> <span class="tag ${finished ? "fixed" : "open"}">${finished ? "Finished" : "Not finished"}</span></p>
    <dl class="metrics">${[
      metric("Started", moment(v.start)), metric(finished ? "Finished" : "Last seen", moment(v.lastSeen)), metric("Ran for", duration(v.elapsed)),
      metric("Jobs finished", v.counts.jobs), metric("Bugs proven", v.counts.bugs), metric("Fixes merged", v.counts.fixes),
    ].join("")}</dl>
    ${v.shift.endReason === undefined ? "" : `<p>${esc(displayText(v.shift.endReason))}</p>`}
    ${finished ? "" : "<p>This run has no completion record, so there is no morning brief for it. Its findings and log are below.</p>"}
    ${site.brief ? `<p><a class="cta" href="/brief">Open ${finished ? "" : "the last finished "}Morning brief</a></p>` : ""}</section>`;
}

function idle(v: View, site: Site): string {
  const command = `npm run night -- --run ${new Date().toISOString().slice(0, 10)}-shift1 --hours 6`;
  return `<header class="live-header"><div><h1>${v.run === "" ? "No run yet" : "No run is live"}</h1><p>Start a shift and this page switches to it by itself.</p></div>
    <p class="shift-health"><strong>${esc(v.health)}</strong></p></header>
    <pre class="command"><code>${command}</code></pre>${v.lastSeen === null ? "" : lastRun(v, site)}`;
}

function navigation(v: View, site: Site, sections: string[][]): string {
  const here = (page: Site["page"]) => site.page === page ? ' aria-current="page"' : "";
  const brief = site.brief || site.page === "brief" ? `<a class="nav-tab" href="/brief"${here("brief")}>Morning brief</a>`
    : '<span class="nav-btn locked" aria-disabled="true" title="Available when the run finishes">Morning brief · locked</span>';
  return `<a class="nav-tab${site.live ? " on-air" : ""}" href="/"${here("live")}>Live run</a>${brief}<span class="nav-sections">${sections.map(([id, label]) => `<a class="nav-btn" href="#${id}">${label}</a>`).join("")}</span>`;
}

export function dashboardHtml(v: View, chat: ChatStatus = "off", site: Site = { page: "live", live: v.ticking, brief: v.shift.ended }): string {
  const running = site.page === "live" && v.ticking;
  const panel = (id: string, title: string, body: string) => `<section id="${id}" data-refresh>${title === "" ? "" : `<h2>${title}</h2>`}${body}</section>`;
  const detail = () => panel("findings", "Findings", findings(v)) + panel("timeline", "Run log", timeline(v));
  const briefing = site.page === "brief" && v.shift.ended;
  const full = running || (site.page === "brief" && !briefing);
  const data = site.morning ?? { results: [] };
  const jumps = data.results.length > 0 ? [["needs", "Needs you"], ["fixes", "Fixes"], ["moments", "Timeline"], ["full-log", "Full log"]] : [["full-log", "Full log"]];
  // Unfinished runs have no brief, so show their log here.
  const unfinished = !full && !v.shift.ended && v.lastSeen !== null;
  const sections = [
    ...(running ? [["activity", "Activity"], ["changes", "Code changes"]] : []),
    ...(full || unfinished ? [["findings", "Findings"], ["timeline", "Run log"]] : []),
    ...(full ? [["crew", "Crew"]] : []),
    ...(briefing ? jumps : []),
  ];
  const lead = site.page === "brief" ? panel("brief", "", v.shift.ended ? morning(v, data) : lockedBrief(v))
    : running ? `${panel("live", "", shiftHeader(v))}<div class="columns">${panel("activity", "Latest activity", recentActions(v))}${panel("changes", "Code changes", codeChanges(v))}</div>`
      : panel("live", "", idle(v, site));
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>MergeSafe | ${site.page === "brief" ? "Morning brief" : "Live run"}</title>
<link rel="stylesheet" href="/dashboard.css">${briefing ? '<link rel="stylesheet" href="/morning.css">' : ""}<script src="/live.js" defer></script>${chat !== "off" ? '<script src="/chat.js" defer></script>' : ""}</head><body data-run="${esc(v.run)}" data-state="${v.ticking ? "live" : "idle"}"${briefing ? ' class="brief-page"' : ""}>
<header class="mast"><div class="wrap mast-inner"><a href="/" class="wordmark"><span class="mark" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></span>MergeSafe</a><nav id="page-nav" data-refresh aria-label="Dashboard">${navigation(v, site, sections)}</nav>${chatToggle(chat)}</div></header>
<main class="wrap"><p id="refresh-error" role="status"></p>
<div class="layout${full ? "" : " solo"}"><div class="primary">
${lead}
${full || unfinished ? detail() : ""}${full ? panel("machine", "Machine", machine(v)) : ""}
</div>
${full ? `<aside id="crew" class="crew-panel" data-refresh aria-label="Crew"><h2>The crew</h2><div class="crew-list">${agentCards(v)}</div></aside>` : ""}</div>
</main>${chatPanel(chat)}<footer class="wrap foot">This dashboard only reads run data. Closing it does not stop the crew.</footer></body></html>`;
}

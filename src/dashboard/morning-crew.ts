import { esc } from "../report/report.ts";
import type { LoggedEvent } from "../workflow/event-log.ts";
import type { SavedResult } from "../workflow/results.ts";
import { crewIcon } from "./crew-icons.ts";
import { agentLabel } from "./live-view.ts";
import type { snapshot } from "./recording.ts";

type View = ReturnType<typeof snapshot>;
type Member = { name: string; value: number; what: string; stats: [string, string][]; tokens: number; shipped?: number };
const USED = /used (\d+) input and (\d+) output tokens, \$([\d.]+)/;
const CODE: [string, string] = ["Runs on", "code"];
const TIRION: [string, string] = ["Runs on", "Tirion"];
const OMEGA: [string, string] = ["Runs on", "Omega"];
const CROWN = `<svg class="crown" viewBox="0 0 48 34" width="48" height="34" aria-hidden="true" focusable="false"><path d="M4 31 2 7l12 10L24 3l10 14L46 7l-2 24z" fill="#ffd93d" stroke="#141935" stroke-width="3" stroke-linejoin="round"/></svg>`;

const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

function spent(events: LoggedEvent[]) {
  let tokens = 0;
  let cost = 0;
  let calls = 0;
  for (const e of events) {
    const used = USED.exec(e.message);
    if (used === null) continue;
    calls += 1;
    tokens += Number(used[1]) + Number(used[2]);
    cost += Number(used[3]);
  }
  const stats: [string, string][] = [["Model tokens", short(tokens)], ["Model cost", `$${cost.toFixed(cost < 0.01 ? 4 : 2)}`]];
  return { tokens, calls, stats };
}

function members(v: View, results: SavedResult[]): Member[] {
  const of = (name: string) => v.events.filter((e) => e.agent === name);
  const investigator = of("investigator");
  const explained = investigator.filter((e) => e.state === "done" && !USED.test(e.message));
  const medic = of("medic");
  const proposed = medic.filter((e) => e.evidence.some((p) => p.kind === "pr"));
  const jobs = new Set(proposed.map((e) => e.job));
  const shipped = results.filter((r) => r.fix?.merged === true && jobs.has(r.id)).length;
  const marshal = of("fire-marshal");
  // Count verdicts, not starts: a restart logs the same check twice.
  const passed = marshal.filter((e) => e.evidence.some((p) => p.label === "merged pull request")).length;
  const rejected = marshal.filter((e) => e.state === "failed").length;
  const arsonist = of("arsonist");
  const libraries = new Set(arsonist.filter((e) => e.job.startsWith("update-")).map((e) => e.job)).size;
  const drills = arsonist.filter((e) => e.message.startsWith("Running condition")).length;
  const read = spent(investigator);
  const wrote = spent(medic);
  const summed = spent(of("reporter"));
  const all: Member[] = [
    { name: "arsonist", value: libraries || drills, what: libraries > 0 ? "library updates checked" : "drills run", stats: libraries > 0 ? [["Safe to merge", String(results.filter((r) => r.update?.verdict === "safe_checked").length)], CODE] : [CODE], tokens: 0 },
    { name: "investigator", value: explained.length, what: "findings explained", stats: [["Lines named", String(explained.filter((e) => e.line !== undefined).length)], ...read.stats, OMEGA], tokens: read.tokens },
    { name: "medic", value: shipped, what: "merged fixes written", stats: [["Pull requests opened", String(proposed.length)], ...wrote.stats, TIRION], tokens: wrote.tokens, shipped },
    { name: "fire-marshal", value: passed + rejected, what: "fixes checked", stats: [["Merged", String(passed)], ["Rejected", String(rejected)], CODE], tokens: 0 },
    { name: "reporter", value: summed.calls, what: summed.calls === 1 ? "summary written" : "summaries written", stats: [...summed.stats, OMEGA], tokens: summed.tokens },
    { name: "guard", value: v.shift.guardLog.split("\n").filter(Boolean).length, what: "machine health checks", stats: [["Memory free, last check", `${v.machine?.memory ?? "?"}%`], ["Disk free, last check", `${v.machine?.disk ?? "?"} GB`], CODE], tokens: 0 },
  ];
  return all.filter((member) => member.value > 0 || member.tokens > 0);
}

// The MVP is read from the log: whoever used the most model tokens.
export function crewSection(v: View, results: SavedResult[]): string {
  const list = members(v, results);
  if (list.length === 0) return "";
  const total = list.reduce((sum, member) => sum + member.tokens, 0);
  const mvp = list.reduce<Member | undefined>((best, member) => (member.tokens > (best?.tokens ?? 0) ? member : best), undefined);
  const merged = results.filter((r) => r.fix?.merged === true).length;
  const card = (member: Member) => {
    const crowned = member === mvp;
    const impact = member.shipped === undefined || member.shipped === 0 ? "" : member.shipped === merged ? " Wrote every merged fix." : ` Wrote ${member.shipped} merged fixes.`;
    return `<li class="member${crowned ? " mvp" : ""}">${crowned ? CROWN : ""}<header>${crewIcon(member.name)}<h3>${esc(agentLabel(member.name))}</h3>${crowned ? '<span class="tag">MVP</span>' : ""}</header>
      <p class="member-count"><strong>${member.value}</strong> ${member.what}</p>${crowned ? `<p class="member-why">Most work: ${Math.round((member.tokens / total) * 100)}% of the model tokens.${impact}</p>` : ""}
      <dl>${member.stats.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl></li>`;
  };
  const ordered = mvp === undefined ? list : [mvp, ...list.filter((member) => member !== mvp)];
  return `<section class="block" id="crew"><h2>The crew</h2><ul class="squad">${ordered.map(card).join("")}</ul></section>`;
}

import { esc } from "../report/report.ts";
import type { LoggedEvent } from "../workflow/event-log.ts";
import type { SavedResult } from "../workflow/results.ts";
import { istClock } from "./clock.ts";
import { displayText } from "./display.ts";
import { evidenceHref, sourceHref } from "./evidence.ts";
import { crewSection } from "./morning-crew.ts";
import type { Morning } from "./morning-data.ts";
import { CUP } from "./morning-scene.ts";
import type { snapshot } from "./recording.ts";

type View = ReturnType<typeof snapshot>;
const clean = (value: string) => esc(displayText(value));
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const needsYou = (results: SavedResult[]) => results.filter((r) => r.status === "needs_human" || r.status === "rejected");
const mergedOf = (results: SavedResult[]) => results.filter((r) => r.fix?.merged === true);
const out = (label: string, href: string | undefined) => (href === undefined ? esc(label) : `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`);
const block = (id: string, title: string, body: string) => `<section class="block" id="${id}"><h2>${title}</h2>${body}</section>`;
const KINDS = [["vulnerability", "security", "#e5484d"], ["bug", "bug", "#f59e0b"], ["smell", "code smell", "#6366f1"], ["hotspot", "hotspot", "#0ea5e9"]] as const;
const SEVERITY = ["BLOCKER", "CRITICAL", "HIGH", "MAJOR", "MEDIUM", "MINOR", "LOW", "INFO"];
const ORDER = ["vulnerability", "hotspot", "bug", "smell"];
const UPDATES: Record<string, [string, string]> = {
  current: ["Up to date", "fixed"], safe_checked: ["Safe to merge", "fixed"], unchecked: ["Tests pass, behaviour not checked", ""],
  behaviour_changed: ["Behaviour changed", "open"], tests_fail: ["Tests fail", "open"], install_failed: ["Install failed", "open"],
};

function prLink(run: string, pr: { number: number; url: string } | undefined, prefix = ""): string {
  return pr === undefined ? "" : out(`${prefix}PR #${pr.number}`, evidenceHref(run, { kind: "pr", label: "pull request", ref: pr.url }));
}

function where(run: string, r: SavedResult): string {
  const fix = r.fix;
  if (fix === undefined) return "";
  const line = fix.investigation?.[0]?.line ?? fix.issue?.line;
  const ref = `${fix.sourceFile}${line === undefined ? "" : `:${line}`}`;
  return `<span>${out(displayText(ref), sourceHref(ref, fix.headSha))}</span>${prLink(run, fix.pr)}`;
}

function tiles(v: View, results: SavedResult[]): string {
  const merged = mergedOf(results).length;
  const stuck = needsYou(results).length;
  const checked = results.filter((r) => r.update !== undefined);
  const safe = checked.filter((r) => r.update?.verdict === "safe_checked").length;
  const tile = (style: string, label: string, value: string | number, note: string) => `<div class="tile ${style}"><dt>${label}</dt><dd class="tile-value">${value}</dd><dd>${note}</dd></div>`;
  return `<dl class="tiles">${tile("good", "Fixes merged", merged, "tests and gate passed")}
    ${tile(stuck > 0 ? "warn" : "", "Need a human", stuck, stuck > 0 ? "listed below" : "nothing waiting")}
    ${tile("", "Libraries checked", checked.length, `${safe} safe to merge`)}
    ${tile("", "Model cost", v.cost === null ? "?" : `$${v.cost.toFixed(2)}`, v.cost === null || merged === 0 ? "for the run" : `$${(v.cost / merged).toFixed(4)} per fix`)}</dl>`;
}

function mix(results: SavedResult[]): string {
  const merged = mergedOf(results);
  const parts = KINDS.map(([kind, label, colour]) => ({ label, colour, n: merged.filter((r) => r.fix?.issue?.kind === kind).length })).filter((p) => p.n > 0);
  const total = parts.reduce((sum, p) => sum + p.n, 0);
  if (total === 0) return "";
  let x = 0;
  const bars = parts.map((p) => {
    const width = (p.n / total) * 100;
    const bar = `<rect x="${x.toFixed(2)}" width="${width.toFixed(2)}" height="8" fill="${p.colour}"/>`;
    x += width;
    return bar;
  }).join("");
  const legend = parts.map((p) => `<li><svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="5" fill="${p.colour}"/></svg> ${p.label === "security" ? `${p.n} security` : plural(p.n, p.label)}</li>`).join("");
  return `<svg class="kindbar" viewBox="0 0 100 8" preserveAspectRatio="none" role="img" aria-label="Merged fixes by kind">${bars}</svg><ul class="legend">${legend}</ul>`;
}

function summary(data: Morning): string {
  const fallback = `The crew merged ${plural(mergedOf(data.results).length, "fix", "fixes")}, each after the tests and the SonarQube gate passed. ${plural(needsYou(data.results).length, "job needs", "jobs need")} a human.`;
  const by = data.summary === undefined ? "Put together from the saved results." : "Written by the Reporter, an Omega model agent, from the saved results.";
  return `<section class="block note"><h2>${CUP}The night in short</h2><p class="lede">${clean(data.summary ?? fallback)}</p>${mix(data.results)}<p class="byline">${by}</p></section>`;
}

function waiting(run: string, results: SavedResult[]): string {
  const items = needsYou(results);
  if (items.length === 0) return "";
  return block("needs", "Needs you", `<ul class="cards">${items.slice(0, 6).map((r) => {
    const reason = r.message.includes("Tirion changed nothing") ? "Tirion made no change, so no pull request was opened." : r.message.slice(0, 220);
    const why = r.fix?.investigation?.[0]?.explanation;
    return `<li class="card warn"><h3>${clean(r.fix?.issue?.message ?? r.title)}</h3><p><strong>${clean(reason)}</strong></p>${why === undefined ? "" : `<p>${clean(why)}</p>`}<p class="where">${where(run, r)}</p></li>`;
  }).join("")}</ul>`);
}

function retries(run: string, results: SavedResult[]): string {
  return results.flatMap((r) => {
    const retry = r.fix?.retry;
    if (retry === undefined) return [];
    const merged = r.fix?.merged === true;
    const behavior = retry.kind === "behavior";
    const title = behavior ? "An independent check caught the first fix" : merged ? "SonarQube said no, then yes" : "SonarQube rejected the first fix";
    return [`<section class="block retry"><h2>${title}</h2><p class="lede">${clean(r.fix?.issue?.message ?? r.title)}</p>
      <p>The first pull request failed ${behavior ? "an independent behavior check" : "the quality gate"} (${clean(retry.reason)}), so the crew closed it and tried again. ${merged ? "The second attempt passed and merged." : "The second attempt did not merge, so it is waiting for you."}</p>
      <p class="where">${prLink(run, retry.firstPr, "Rejected ")}${prLink(run, r.fix?.pr, merged ? "Merged " : "Second ")}</p></section>`];
  }).join("");
}

const rank = (r: SavedResult) => {
  const severity = SEVERITY.indexOf(r.fix?.issue?.severity ?? "");
  return (severity < 0 ? SEVERITY.length : severity) * 10 + ORDER.indexOf(r.fix?.issue?.kind ?? "");
};

// One per rule, for variety. Unconfirmed findings stay in the full log only.
function biggest(results: SavedResult[]): SavedResult[] {
  const seen = new Set<string>();
  return mergedOf(results).filter((r) => r.fix?.issue !== undefined && !/cannot be confirmed/i.test(r.fix.investigation?.[0]?.explanation ?? "")).sort((a, b) => rank(a) - rank(b)).filter((r) => {
    const rule = r.fix?.issue?.rule ?? r.id;
    if (seen.has(rule)) return false;
    seen.add(rule);
    return true;
  }).slice(0, 6);
}

function fixes(run: string, results: SavedResult[]): string {
  const picked = biggest(results);
  if (picked.length === 0) return "";
  return block("fixes", "Biggest fixes", `<p class="section-note">Every merged fix passed the target’s tests and the SonarQube gate on its exact commit.</p><ul class="cards">${picked.map((r) => {
    const severity = (r.fix?.issue?.severity ?? "").toLowerCase();
    const kind = KINDS.find(([name]) => name === r.fix?.issue?.kind)?.[1] ?? "issue";
    const why = r.fix?.investigation?.[0]?.explanation;
    return `<li class="card"><span class="chip ${esc(severity)}">${esc(severity)} ${kind}</span><h3>${clean(r.fix?.issue?.message ?? r.title)}</h3>${why === undefined ? "" : `<p>${clean(why)}</p>`}<p class="where">${where(run, r)}</p></li>`;
  }).join("")}</ul>`);
}

function moments(v: View, results: SavedResult[]): string {
  const list: { at: string; what: string }[] = [];
  const add = (at: string | number | null | undefined, what: string) => {
    if (at !== null && at !== undefined) list.push({ at: new Date(at).toISOString(), what });
  };
  const pr = (e: LoggedEvent | undefined) => {
    const proof = e?.evidence.find((p) => p.kind === "pr");
    return proof === undefined ? "" : ` ${out("See the pull request", evidenceHref(v.run, proof))}`;
  };
  const merges = v.events.filter((e) => e.agent === "fire-marshal" && e.evidence.some((p) => p.label === "merged pull request"));
  add(v.start, "Shift started");
  add(merges[0]?.at, `First fix merged.${pr(merges[0])}`);
  for (const at of v.restarts) add(at, "The crew restarted and picked up where it stopped");
  for (const e of v.events) {
    if (e.agent === "fire-marshal" && e.message.startsWith("The SonarQube gate failed")) add(e.at, "SonarQube rejected a fix, and the crew tried again");
    if (e.agent === "shift" && e.message.endsWith("needs_human")) add(e.at, `Left for you: <code>${clean(results.find((r) => r.id === e.job)?.fix?.sourceFile ?? e.job)}</code>`);
  }
  for (const line of v.shift.log.split("\n")) if (line.includes(" queue refreshed")) add(line.slice(0, 24), "SonarQube reported new issues, and the crew took them on");
  if (merges.length > 1) add(merges.at(-1)?.at, `Last fix merged.${pr(merges.at(-1))}`);
  add(v.lastSeen, "Shift ended");
  list.sort((a, b) => a.at.localeCompare(b.at));
  return block("moments", "Key moments", `<ol class="moments">${list.map((m) => `<li><time datetime="${m.at}">${istClock(m.at).slice(0, 5)}</time><span>${m.what}</span></li>`).join("")}</ol>`);
}

function libraries(results: SavedResult[]): string {
  const rows = results.flatMap((r) => {
    const u = r.update;
    if (u === undefined) return [];
    const [label, style] = UPDATES[u.verdict] ?? [u.verdict, ""];
    return [`<tr><td><code>${clean(u.lib)}</code></td><td>${u.installed === u.latest ? clean(u.installed) : `${clean(u.installed)} to ${clean(u.latest)}`}</td><td><span class="tag ${style}">${esc(label)}</span></td></tr>`];
  });
  return rows.length === 0 ? "" : block("updates", "Library updates", `<div class="table-scroll"><table><thead><tr><th scope="col">Library</th><th scope="col">Version</th><th scope="col">Verdict</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>`);
}

export function morningBody(v: View, data: Morning): string {
  const r = data.results;
  return `${tiles(v, r)}${summary(data)}${waiting(v.run, r)}${crewSection(v, r)}${retries(v.run, r)}${fixes(v.run, r)}${moments(v, r)}${libraries(r)}`;
}

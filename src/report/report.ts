import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runDir } from "../workflow/event-log.ts";
import type { ShiftState } from "../workflow/night.ts";
import { loadResults } from "../workflow/results.ts";
import type { SavedResult } from "../workflow/results.ts";
import { loadSummary } from "./summary.ts";
import type { ReporterSummary } from "./summary.ts";

export const esc = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Only web links become links; everything else is shown as text.
const link = (label: string, url: string | undefined): string => (url !== undefined && /^https?:\/\//.test(url) ? `<a href="${esc(url)}">${esc(label)}</a>` : esc(label));
const money = (usd: number): string => `$${usd.toFixed(4)}`;

export interface Counts {
  updatesChecked: number;
  safe: number;
  notChecked: number;
  fixed: number;
  needYou: number;
}

export function countResults(results: SavedResult[]): Counts {
  const updates = results.filter((r) => r.kind === "update" && r.update !== undefined);
  return {
    updatesChecked: updates.length,
    safe: updates.filter((r) => r.update?.verdict === "safe_checked").length,
    notChecked: updates.filter((r) => r.update?.verdict === "unchecked").length,
    fixed: results.filter((r) => r.kind === "fix" && r.status === "done").length,
    needYou: results.filter((r) => r.status === "needs_human").length,
  };
}

export const verdictLine = (c: Counts): string =>
  `${c.updatesChecked} updates checked. ${c.safe} safe to merge. ${c.notChecked} tests pass, behaviour not checked. ${c.fixed} fixed. ${c.needYou} need you.`;

const VERDICT_TEXT: Record<string, string> = {
  current: "already the latest",
  safe_checked: "safe to merge (tests and drills match)",
  unchecked: "tests pass, behaviour not checked",
  behaviour_changed: "behaviour changed",
  tests_fail: "tests fail",
  install_failed: "could not install",
};

function updateRows(results: SavedResult[]): string {
  const rows = results.filter((r) => r.update !== undefined).map((r) => {
    const u = r.update as NonNullable<SavedResult["update"]>;
    const what = [u.summary, ...u.differences].map(esc).join("<br>");
    const proof = u.releasesChecked.length > 0 ? `checked ${u.releasesChecked.map(esc).join(", ")}` : "no release needed checking";
    return `<tr><td>${esc(u.lib)}</td><td>${esc(u.installed)} &rarr; ${esc(u.latest)}</td><td>${esc(VERDICT_TEXT[u.verdict] ?? u.verdict)}</td><td>${what}</td><td>${proof}</td></tr>`;
  });
  return rows.length === 0 ? "<p>No update checked yet.</p>" : `<table><tr><th>Library</th><th>Version</th><th>Verdict</th><th>What changed</th><th>Proof</th></tr>${rows.join("")}</table>`;
}

// A claim with no evidence is shown as unproven.
function proofOf(fix: NonNullable<SavedResult["fix"]>): string {
  const parts: string[] = [];
  if (fix.pr !== undefined) parts.push(link(`pull request #${fix.pr.number}`, fix.pr.url));
  if (fix.testCommit !== undefined) parts.push(`failing test ${esc(fix.testCommit.slice(0, 7))}`);
  if (fix.fixCommit !== undefined) parts.push(`fix ${esc(fix.fixCommit.slice(0, 7))}`);
  if (fix.tests !== undefined) parts.push(`${fix.tests.tests} tests, ${fix.tests.fail} failing`);
  if (fix.gate !== undefined) parts.push(link(`quality gate ${esc(fix.gate.status)}`, fix.gate.url));
  return parts.length > 0 ? parts.join("; ") : "<strong>unproven</strong>: no evidence saved";
}

function bugRows(results: SavedResult[], run: string): string {
  const rows = results.filter((r) => r.kind === "fix" && r.fix !== undefined).map((r) => {
    const fix = r.fix as NonNullable<SavedResult["fix"]>;
    const before = (fix.findings ?? []).map((f) => `${esc(f.title)} (shown under ${esc(f.conditions.join(", "))})`).join("<br>");
    const drills = fix.findings !== undefined && fix.findings.length > 0 ? ` Drills: <code>runs/${esc(run)}/drills/</code>` : "";
    const why = (fix.investigation ?? []).map((i) => `<br><small>Investigator: ${esc(i.explanation)}${i.line === undefined ? "" : ` (line ${i.line})`}</small>`).join("");
    const second = fix.retry === undefined ? "" : `<br><small>second attempt after the SonarQube gate failed on <a href="${esc(fix.retry.firstPr.url)}">pull request #${fix.retry.firstPr.number}</a>: ${esc(fix.retry.reason)}</small>`;
    const state = `${r.status === "done" ? "fixed and merged" : r.status === "nothing_to_fix" ? "no longer found" : esc(r.status.replace("_", " "))}${second}`;
    return `<tr><td>${esc(r.title)}<br><small>${esc(fix.sourceFile)}</small></td><td>${before === "" ? esc(fix.issue?.message ?? "") : before}${why}</td><td>${state}</td><td>${r.status === "done" ? proofOf(fix) : "<strong>unproven</strong>"}${drills}</td></tr>`;
  });
  return rows.length === 0 ? "<p>No bug found yet.</p>" : `<table><tr><th>Bug</th><th>Before</th><th>After</th><th>Proof</th></tr>${rows.join("")}</table>`;
}

function list(items: SavedResult[], empty: string): string {
  return items.length === 0 ? `<p>${empty}</p>` : `<ul>${items.map((r) => `<li><strong>${esc(r.title)}</strong>: ${esc(r.message)}${r.fix?.pr === undefined ? "" : ` (${link(`pull request #${r.fix.pr.number}`, r.fix.pr.url)})`}</li>`).join("")}</ul>`;
}

const summaryHtml = (summary: ReporterSummary | undefined): string =>
  summary === undefined ? "" : `<h2>Summary</h2>\n<p>${esc(summary.text).replace(/\n+/g, "<br>")}</p>\n<p class="note">Written by the Reporter model from the saved results. The counts, verdicts and proof links in this report come from code.</p>\n`;

export function buildReportHtml(state: ShiftState, results: SavedResult[], summary?: ReporterSummary): string {
  const counts = countResults(results);
  const total = results.reduce((sum, r) => sum + r.usage.costUsd, 0) + (summary?.usage.costUsd ?? 0);
  const tokens = results.reduce((sum, r) => ({ input: sum.input + r.usage.inputTokens, output: sum.output + r.usage.outputTokens }), { input: (summary?.usage.inputTokens ?? 0), output: (summary?.usage.outputTokens ?? 0) });
  const rejected = results.filter((r) => r.status === "rejected");
  const needs = results.filter((r) => r.status === "needs_human");
  const status = state.ended === undefined ? "still running" : `ended: ${esc(state.ended)}`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Safe to Merge: ${esc(state.run)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:1000px;margin:2rem auto;padding:0 1rem;color:#1b1b1b}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:.4rem .6rem;text-align:left;vertical-align:top}th{background:#f3f3f3}code{background:#f3f3f3;padding:0 .2rem}.verdict{font-size:1.25rem;font-weight:600}.note{background:#fff8e1;border:1px solid #e6d28a;padding:.6rem .8rem}</style></head><body>
<h1>Good morning.</h1>
<p>Safe to Merge · night shift ${esc(state.run)}</p>
<p>${status}. Started ${esc(state.startedAt)}, deadline ${esc(state.deadline)}.</p>
<p class="verdict">${esc(verdictLine(counts))}</p>
${summaryHtml(summary)}
<h2>Updates</h2>
${updateRows(results)}
<h2>Bugs found in the app</h2>
${bugRows(results, state.run)}
<h2>Fixes that were rejected</h2>
${list(rejected, "None.")}
<h2>Needs a human</h2>
${list(needs.filter((r) => r.kind === "fix"), "No fix needs you.")}
${needs.some((r) => r.kind === "update") ? list(needs.filter((r) => r.kind === "update"), "") : ""}
<h2>Cost</h2>
<p>Spent ${esc(money(total))} of ${esc(money(state.budgetUsd))} (${tokens.input} input and ${tokens.output} output tokens${summary === undefined ? "" : `, including ${esc(money(summary.usage.costUsd))} for ${summary.calls} Reporter call(s)`}). Model jobs stop at the budget; update checks cost nothing.</p>
<table><tr><th>Job</th><th>Status</th><th>Tokens in / out</th><th>Cost</th></tr>${results.filter((r) => r.usage.costUsd > 0).map((r) => `<tr><td>${esc(r.title)}</td><td>${esc(r.status)}</td><td>${r.usage.inputTokens} / ${r.usage.outputTokens}</td><td>${esc(money(r.usage.costUsd))}</td></tr>`).join("")}</table>
</body></html>
`;
}

// Rebuilt from the saved results only, after every job.
export function writeReport(runsDir: string, state: ShiftState): string {
  const file = join(runDir(runsDir, state.run), "report.html");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, buildReportHtml(state, loadResults(runsDir, state.run), loadSummary(runsDir, state.run)));
  renameSync(`${file}.tmp`, file);
  return file;
}

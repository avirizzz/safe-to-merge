import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { findBinary } from "../agents/binaries.ts";
import { scrub } from "../workflow/event-log.ts";
import { evidenceHref, readArtifact } from "./evidence.ts";
import { readMorning } from "./morning-data.ts";
import { readRun } from "./runs.ts";
import { technicalReport } from "./technical-report.ts";
import { dashboardHtml } from "./view.ts";

const archives = [["2026-12-23-trial3", "Three-hour trial"], ["2026-12-23-shift1", "Six-hour shift"]] as const;
const staging = resolve("tmp/dashboard-vercel");
const gitBinary = findBinary("git");
const output = join(staging, ".vercel/output");
const staticDir = join(output, "static");
const functionDir = join(output, "functions/ask.func");
const data = join(functionDir, "runs");
if (existsSync(output)) throw new Error("Use a fresh staging directory so stale files cannot be deployed");
execFileSync(gitBinary, ["diff", "--quiet", "HEAD", "--", ...archives.map(([run]) => `runs/${run}`)]);

function save(path: string, body: string | Buffer) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
}

function copy(path: string, dest: string) {
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(path, dest);
}

const publicText = (value: string) => scrub(value).replace(/\/(?:Users|home)\/[\w.-]+\//g, "/[local]/");
const readPublic = (path: string) => {
  const value = readFileSync(path, "utf8");
  const json = (line: string) => JSON.stringify(JSON.parse(line, (_key, v: unknown) => typeof v === "string" ? publicText(v) : v));
  if (path.endsWith(".json")) return json(value);
  if (path.endsWith(".jsonl")) return `${value.trimEnd().split("\n").map(json).join("\n")}\n`;
  return publicText(value);
};

for (const [run] of archives) {
  const root = `runs/${run}`;
  const names = execFileSync(gitBinary, ["ls-tree", "-rz", "--name-only", "HEAD", "--", root], { encoding: "utf8" }).split("\0");
  const pathPattern = /^(?:events\.jsonl|shift\.log|guard\.log|(?:brief-)?summary\.json|(?:results|drills)\/[\w-]+\.json)$/;
  for (const path of names) {
    const name = path.slice(root.length + 1);
    if (pathPattern.test(name)) save(join(data, run, name), readPublic(path));
  }
  const view = readRun(data, run);
  if (!view.shift.ended || !view.events.length) throw new Error(`Incomplete archive: ${run}`);
  const morning = readMorning(data, run);
  view.counts.fixes = morning.results.filter((r) => r.fix?.merged === true).length;
  save(join(data, run, "hosted-counts.json"), JSON.stringify({ fixes: view.counts.fixes }));
  const navigation = `<span class="nav-sections">${archives.map(([id, label]) => `<a class="nav-btn" href="/${id}/brief.html"${id === run ? ' aria-current="true"' : ""}>${label}</a>`).join("")}</span>`;
  for (const page of ["brief", "live"] as const) {
    const html = dashboardHtml(view, "enabled", { page, live: false, brief: true, morning });
    const hosted = html.replace(/href="(\/|\/brief|\/technical-report\.pdf|\/evidence\/[^"]+)"/g, (_match, path: string) => {
      const dest = path === "/" ? "/recording.html" : path === "/brief" ? "/brief.html" : path;
      return `href="/${run}${dest}"`;
    }).replace("</nav>", `${navigation}</nav>`).replace('>Live run</a>', '>Run recording</a>').replace("go to OpenRouter.", "go to Groq.").replace("<body ", `<body data-brief="/${run}/brief.html" `);
    save(join(staticDir, run, page === "brief" ? "brief.html" : "recording.html"), hosted);
    if (page === "brief" && run === archives[0][0]) save(join(staticDir, "index.html"), hosted);
  }
  save(join(staticDir, run, "technical-report.pdf"), technicalReport(view, join(data, run)));
  const links = new Set(view.events.flatMap((e) => e.evidence.map((p) => evidenceHref(run, p))).filter((href): href is string => href?.startsWith("/evidence/") === true));
  for (const href of links) {
    const body = readArtifact(join(data, run), run, href.slice("/evidence".length), view.events);
    if (body !== undefined) save(join(staticDir, run, href), body);
  }
}

for (const asset of ["dashboard.css", "morning.css", "live.js", "chat.js"]) copy(join("src/dashboard", asset), join(staticDir, asset));
for (const file of ["brief", "chat", "chat-limit", "chat-route", "clock", "display", "hosted-chat", "recording", "runs"]) {
  copy(`src/dashboard/${file}.ts`, join(functionDir, `dashboard/${file}.ts`));
}
copy("src/workflow/event-log.ts", join(functionDir, "workflow/event-log.ts"));
save(join(functionDir, "package.json"), JSON.stringify({ type: "module" }));
save(join(functionDir, "handler.mjs"), 'export { handler as default } from "./dashboard/hosted-chat.ts";\n');
save(join(functionDir, ".vc-config.json"), JSON.stringify({ runtime: "nodejs22.x", handler: "handler.mjs", launcherType: "Nodejs", maxDuration: 40 }));
save(join(output, "config.json"), JSON.stringify({ version: 3, routes: [
  { src: "/(.*)", headers: { "Content-Security-Policy": "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" }, continue: true },
  { src: "^/$", dest: "/index.html" }, { handle: "filesystem" },
] }));
console.log(`Dashboard-only Vercel bundle: ${staging}`);

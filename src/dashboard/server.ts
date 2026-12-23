import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import { runDir } from "../workflow/event-log.ts";
import { chatRoute } from "./chat-route.ts";
import type { RunChat } from "./chat.ts";
import { readArtifact } from "./evidence.ts";
import type { snapshot } from "./recording.ts";
import { readMorning } from "./morning-data.ts";
import { readRun, survey } from "./runs.ts";
import { technicalReport } from "./technical-report.ts";
import type { Site } from "./view.ts";

export const HOST = "127.0.0.1";

interface DashboardOptions {
  // Unset: follow the current run.
  run?: string;
  runsDir: string;
  render: (view: ReturnType<typeof snapshot>, site: Site) => string;
  assets?: ReadonlyMap<string, { type: string; body: string }>;
  chat?: RunChat;
}

function reply(res: ServerResponse, status: number, body: string | Buffer, type = "text/plain") {
  res.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": typeof body === "string" ? `${type}; charset=utf-8` : type,
    "Content-Security-Policy": "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

export function createDashboard({ run, runsDir, render, assets, chat }: DashboardOptions) {
  if (run !== undefined) runDir(runsDir, run);
  // The two pages can show different runs.
  const named = (query: string) => run ?? new URLSearchParams(query).get("run") ?? survey(runsDir).current;
  const ask = chat === undefined ? undefined : chatRoute(chat, (url) => readRun(runsDir, named(url.split("?")[1] ?? "") || undefined));
  const server = createServer({ requestTimeout: 35_000 }, (req, res) => {
    const host = `${HOST}:${req.socket.localPort}`;
    if (req.headers.host !== host) return reply(res, 403, "Open the dashboard using its 127.0.0.1 address.");
    const [path = "", query = ""] = (req.url ?? "").split("?", 2);
    if (req.method === "POST" && path === "/ask" && ask !== undefined) {
      void ask(req, `http://${host}`).then(({ status, body }) => reply(res, status, JSON.stringify(body), "application/json"));
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      return reply(res, 405, "This dashboard is read-only.");
    }
    const asset = assets?.get(path);
    if (asset !== undefined) return reply(res, 200, asset.body, asset.type);
    if (!["/", "/brief", "/technical-report.pdf"].includes(path) && !path.startsWith("/evidence/")) return reply(res, 404, "Not found.");
    try {
      if (path.startsWith("/evidence/")) {
        const view = readRun(runsDir, named(query) || undefined);
        const body = view.run === "" ? undefined : readArtifact(runDir(runsDir, view.run), view.run, path.slice("/evidence".length), view.events);
        return body === undefined ? reply(res, 404, "No saved evidence at this link.") : reply(res, 200, body, "application/json");
      }
      const found = survey(runsDir);
      const page = path === "/" ? "live" : "brief";
      const view = readRun(runsDir, run ?? (page === "live" ? found.current : found.finished ?? found.current));
      if (path === "/technical-report.pdf") {
        if (!view.shift.ended) return reply(res, 404, "The technical report is available only after the run finishes.");
        const pdf = req.method === "HEAD" ? Buffer.alloc(0) : technicalReport(view, runDir(runsDir, view.run));
        res.setHeader("Content-Disposition", `attachment; filename="safe-to-merge-${view.run}.pdf"`);
        return reply(res, 200, pdf, "application/pdf");
      }
      const live = page === "live" ? view.ticking : run === undefined && found.running && found.current !== view.run;
      const brief = page === "brief" || run !== undefined ? view.shift.ended : found.finished !== undefined;
      const morning = page === "brief" && view.shift.ended ? { morning: readMorning(runsDir, view.run) } : {};
      return reply(res, 200, render(view, { page, live, brief, ...morning }), "text/html");
    } catch {
      return reply(res, 500, "Could not read the run logs. Check the saved logs and reload this page.");
    }
  });
  return server;
}

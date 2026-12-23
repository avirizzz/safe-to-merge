import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import type { ServerResponse } from "node:http";
import { eventsPath, readEvents, runDir } from "../workflow/event-log.ts";
import { chatRoute } from "./chat-route.ts";
import type { RunChat } from "./chat.ts";
import { readArtifact } from "./evidence.ts";
import { snapshot } from "./recording.ts";
import { technicalReport } from "./technical-report.ts";

export const HOST = "127.0.0.1";

interface DashboardOptions {
  run: string;
  mode: "recording" | "live";
  runsDir: string;
  render: (view: ReturnType<typeof snapshot>) => string;
  assets?: ReadonlyMap<string, { type: string; body: string }>;
  chat?: RunChat;
}

const optionalLog = (file: string) => existsSync(file) ? readFileSync(file, "utf8") : "";

function completedJob(file: string, run: string): boolean {
  try {
    const summary = JSON.parse(optionalLog(file)) as { runId?: string } | null;
    return summary?.runId === run;
  } catch {
    return false;
  }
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

export function createDashboard({ run, mode, runsDir, render, assets, chat }: DashboardOptions) {
  const folder = runDir(runsDir, run);
  const eventFile = eventsPath(runsDir, run);
  const shiftFile = join(folder, "shift.log");
  const readView = () => {
    // Read completion first, so an export cannot see the end marker but miss earlier events.
    const shiftLog = optionalLog(shiftFile);
    const jobFinished = mode === "recording" && shiftLog === "" && completedJob(join(folder, "summary.json"), run);
    return snapshot(run, mode, readEvents(eventFile), shiftLog, optionalLog(join(folder, "guard.log")), Date.now(), jobFinished);
  };
  const ask = chat === undefined ? undefined : chatRoute(chat, readView);
  const server = createServer({ requestTimeout: 35_000 }, (req, res) => {
    const host = `${HOST}:${req.socket.localPort}`;
    if (req.headers.host !== host) return reply(res, 403, "Open the dashboard using its 127.0.0.1 address.");
    if (req.method === "POST" && req.url === "/ask" && ask !== undefined) {
      void ask(req, `http://${host}`).then(({ status, body }) => reply(res, status, JSON.stringify(body), "application/json"));
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      return reply(res, 405, "This dashboard is read-only.");
    }
    const path = req.url ?? "";
    const asset = assets?.get(path);
    if (asset !== undefined) return reply(res, 200, asset.body, asset.type);
    if (path !== "/" && path !== "/technical-report.pdf" && !path.startsWith("/evidence/")) return reply(res, 404, "Not found.");
    if (mode === "recording" && !existsSync(eventFile) && !existsSync(shiftFile)) return reply(res, 404, "No saved logs for this run. Check the --run name or use --live to follow a shift.");
    try {
      if (path.startsWith("/evidence/")) {
        const body = readArtifact(folder, run, path.slice("/evidence".length), readEvents(eventFile));
        return body === undefined ? reply(res, 404, "No saved evidence at this link.") : reply(res, 200, body, "application/json");
      }
      const view = readView();
      if (path === "/technical-report.pdf") {
        if (!view.shift.ended) return reply(res, 404, "The technical report is available only after the run finishes.");
        const pdf = req.method === "HEAD" ? Buffer.alloc(0) : technicalReport(view, folder);
        res.setHeader("Content-Disposition", `attachment; filename="safe-to-merge-${run}.pdf"`);
        return reply(res, 200, pdf, "application/pdf");
      }
      return reply(res, 200, render(view), "text/html");
    } catch {
      return reply(res, 500, "Could not read the run logs. Check the saved logs and reload this page.");
    }
  });
  return server;
}

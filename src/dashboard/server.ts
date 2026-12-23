import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import type { ServerResponse } from "node:http";
import { eventsPath, readEvents, runDir } from "../workflow/event-log.ts";
import { chatRoute } from "./chat-route.ts";
import type { RunChat } from "./chat.ts";
import { readArtifact } from "./evidence.ts";
import { snapshot } from "./recording.ts";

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

function reply(res: ServerResponse, status: number, body: string, type = "text/plain") {
  res.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": `${type}; charset=utf-8`,
    "Content-Security-Policy": "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

export function createDashboard({ run, mode, runsDir, render, assets, chat }: DashboardOptions) {
  const folder = runDir(runsDir, run);
  const eventFile = eventsPath(runsDir, run);
  const readView = () => snapshot(run, mode, readEvents(eventFile), optionalLog(join(folder, "shift.log")), optionalLog(join(folder, "guard.log")));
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
    if (path !== "/" && !path.startsWith("/evidence/")) return reply(res, 404, "Not found.");
    if (mode === "recording" && !existsSync(eventFile)) return reply(res, 404, "No saved events for this run. Check the --run name or use --live to follow a shift.");
    try {
      if (path.startsWith("/evidence/")) {
        const body = readArtifact(folder, run, path.slice("/evidence".length), readEvents(eventFile));
        return body === undefined ? reply(res, 404, "No saved evidence at this link.") : reply(res, 200, body, "application/json");
      }
      return reply(res, 200, render(readView()), "text/html");
    } catch {
      return reply(res, 500, "Could not read the run logs. Check the saved logs and reload this page.");
    }
  });
  return server;
}

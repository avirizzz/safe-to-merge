import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { chatLimiter, clientIp } from "./chat-limit.ts";
import { chatRoute } from "./chat-route.ts";
import { createGroqChat } from "./chat.ts";
import type { RunChat } from "./chat.ts";
import { readRun } from "./runs.ts";

const runs = new Set(["2026-12-23-trial3", "2026-12-23-shift1"]);
const folder = fileURLToPath(new URL("../runs/", import.meta.url));

export function hostedChat(readView: (run: string) => Parameters<RunChat>[0], env: NodeJS.ProcessEnv, send: typeof fetch = fetch) {
  const key = env["GROQ_API_KEY"]?.trim();
  const model = env["DASHBOARD_CHAT_MODEL"]?.trim() || "openai/gpt-oss-120b";
  const takeSlot = chatLimiter();
  const ask = key ? chatRoute(createGroqChat(key, model, send), (url) => readView(new URL(url, "https://dashboard.invalid").searchParams.get("run") ?? ""), true) : undefined;
  return async (req: IncomingMessage, res: ServerResponse) => {
    const reply = (status: number, body: object) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      res.end(JSON.stringify(body));
    };
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return reply(405, { error: "Use POST for chat." });
    }
    const host = req.headers.host;
    if (!host || req.headers.origin !== `https://${host}` || req.headers["content-type"] !== "application/json") return reply(403, { error: "Use chat from the dashboard." });
    const run = new URL(req.url ?? "/", "https://dashboard.invalid").searchParams.get("run");
    if (run === null || !runs.has(run)) return reply(404, { error: "This run is not published here." });
    if (!ask) return reply(503, { error: "Hosted chat is not configured yet." });
    const ip = clientIp(req.headers["x-vercel-forwarded-for"] ?? req.headers["x-forwarded-for"]);
    if (ip === undefined) return reply(503, { error: "Chat could not identify this connection for rate limiting." });
    const retry = takeSlot(ip);
    if (retry > 0) {
      res.setHeader("Retry-After", retry);
      return reply(429, { error: "Chat allows up to 20 requests per hour per IP address. Try again later." });
    }
    const result = await ask(req, `https://${host}`);
    reply(result.status, result.body);
  };
}

export const handler = hostedChat((run) => {
  const view = readRun(folder, run);
  if (view.events.length === 0) throw new Error("The packaged run has no events.");
  const counts = JSON.parse(readFileSync(join(folder, run, "hosted-counts.json"), "utf8")) as { fixes: number };
  return { ...view, counts: { ...view.counts, fixes: counts.fixes } };
}, process.env);

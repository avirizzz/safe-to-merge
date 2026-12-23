import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createDashboard, HOST } from "./server.ts";
import { dashboardHtml } from "./view.ts";
import { createOpenRouterChat } from "./chat.ts";

const { values } = parseArgs({ options: { run: { type: "string" }, live: { type: "boolean" }, chat: { type: "boolean" }, "no-chat": { type: "boolean" }, port: { type: "string", default: "4173" } } });
const port = Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535 || (values.live === true && values.run === undefined)) {
  throw new Error("Usage: npm run dashboard -- [--run YYYY-MM-DD-name] [--live] [--no-chat] [--port 4173]");
}
// Chat is on by default; --no-chat keeps the dashboard fully offline.
const wantChat = values["no-chat"] !== true;
const run = values.run ?? "2026-12-23-trial2";
const mode = values.live === true ? "live" : "recording";
const asset = (name: string, type: string) => ({ type, body: readFileSync(new URL(name, import.meta.url), "utf8") });
const assets = new Map([["/dashboard.css", asset("dashboard.css", "text/css")], ["/live.js", asset("live.js", "text/javascript")]]);
if (wantChat && existsSync(".env")) process.loadEnvFile(".env");
const key = process.env["OPENROUTER_API_KEY"]?.trim();
const model = (process.env["DASHBOARD_CHAT_MODEL"] ?? process.env["OMEGA_MODEL"] ?? process.env["TIRION_NIGHT_MODEL"])?.trim().replace(/^openrouter:/, "");
const chat = wantChat && key && model ? createOpenRouterChat(key, model) : undefined;
if (wantChat) assets.set("/chat.js", asset("chat.js", "text/javascript"));
const chatStatus = chat !== undefined ? "enabled" : wantChat ? "not configured" : "off";
const server = createDashboard({ run, mode, runsDir: "runs", render: (view) => dashboardHtml(view, chatStatus), assets, chat });
server.listen(port, HOST, () => console.log(`MergeSafe (${mode}: ${run}): http://${HOST}:${port}/`));

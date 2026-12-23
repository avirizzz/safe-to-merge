import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createDashboard, HOST } from "./server.ts";
import { dashboardHtml } from "./view.ts";

const { values } = parseArgs({ options: { run: { type: "string" }, live: { type: "boolean" }, port: { type: "string", default: "4173" } } });
const port = Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535 || (values.live === true && values.run === undefined)) {
  throw new Error("Usage: npm run dashboard -- [--run YYYY-MM-DD-name] [--live] [--port 4173]");
}
const run = values.run ?? "2026-12-23-trial2";
const mode = values.live === true ? "live" : "recording";
const asset = (name: string, type: string) => ({ type, body: readFileSync(new URL(name, import.meta.url), "utf8") });
const assets = new Map([["/dashboard.css", asset("dashboard.css", "text/css")], ["/live.js", asset("live.js", "text/javascript")]]);
const server = createDashboard({ run, mode, runsDir: "runs", render: dashboardHtml, assets });
server.listen(port, HOST, () => console.log(`Safe to Merge (${mode}: ${run}): http://${HOST}:${port}/`));

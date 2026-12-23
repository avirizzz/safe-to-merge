// One night run with a fake model, a fake publisher and a fake probe. plug-test.ts runs it, kills it and runs it again.
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Publisher } from "../../src/agents/publisher.ts";
import type { TirionRunner } from "../../src/agents/tirion-runner.ts";
import type { UpdateProbe } from "../../src/agents/updates.ts";
import { eventsPath, openEventLog } from "../../src/workflow/event-log.ts";
import { runNight } from "../../src/workflow/night.ts";
import type { QueueItem } from "../../src/workflow/night.ts";
import { createRunItem } from "../../src/workflow/night-items.ts";
import { FIXED, write } from "../helpers/fakes.ts";

const dir = process.env["PLUG_DIR"] as string;
const target = process.env["PLUG_TARGET"] as string;
const killAtGate = process.env["PLUG_KILL_AT_GATE"] === undefined ? undefined : Number(process.env["PLUG_KILL_AT_GATE"]);
const RUN = "2026-12-23-plug";
const steps = join(dir, "steps.log");
const note = (line: string) => appendFileSync(steps, `${line}\n`);
const count = (prefix: string) => (readFileSync(steps, "utf8").match(new RegExp(`^${prefix}`, "gm")) ?? []).length;

const runner: TirionRunner = async (request) => {
  note(`model ${request.label}`);
  write(request.worktree, "src/pay.js", FIXED);
  return { ok: true, usable: true, exitCode: 0, finalText: "", usage: { inputTokens: 10, outputTokens: 1, costUsd: 0.001 } };
};

let prs = 0;
const publisher: Publisher = {
  push: async (_worktree, branch) => void note(`push ${branch}`),
  openPr: async ({ branch }) => (note(`open ${branch}`), { number: (prs += 1), url: `https://github.com/example/target/pull/${prs}` }),
  // Not a finished step: the killed one runs again on purpose.
  waitForGate: async () => {
    note("gate-start");
    if (killAtGate !== undefined && count("gate-start") === killAtGate) process.kill(process.pid, "SIGKILL");
    return { status: "OK", detail: "gate passed" };
  },
  comment: async () => undefined,
  closePr: async () => undefined,
  merge: async (number) => void note(`merge ${number}`),
};

const probe: UpdateProbe & { cleanup(lib: string): void } = {
  covered: () => false,
  versions: async () => ({ installed: "1.0.0", latest: "1.1.0", between: ["1.1.0"] }),
  check: async (lib, version) => (note(`check ${lib} ${version}`), { tests: { ok: true, tests: 5, fail: 0 } }),
  cleanup: () => undefined,
};

const issue = (key: string) => ({ key, rule: "jssecurity:S1", kind: "vulnerability", severity: "HIGH", file: "src/pay.js", line: 1, message: "fake issue" });
const queue: QueueItem[] = [
  { id: "f1", kind: "fix", data: { source: "sonar", issue: issue("AaPlug0001") } },
  { id: "f2", kind: "fix", data: { source: "sonar", issue: issue("AaPlug0002") } },
  { id: "u1", kind: "update", data: { lib: "lib-a" } },
  { id: "u2", kind: "update", data: { lib: "lib-b" } },
];

const runsDir = join(dir, "runs");
const stateDir = join(dir, "state");
const runItem = createRunItem({ run: RUN, runsDir, stateDir, targetDir: target, worktreeRoot: join(dir, "worktrees"), runner, publisher, log: openEventLog(eventsPath(runsDir, RUN)), probe });
await runNight({ run: RUN, hours: 6, budgetUsd: 1, runsDir, stateDir }, { buildQueue: async () => queue, pullTarget: async () => void note("pull"), runItem });

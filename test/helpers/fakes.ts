import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gitOk } from "../../src/agents/git.ts";
import type { GateResult, Publisher } from "../../src/agents/publisher.ts";
import type { TirionRequest, TirionResult, TirionRunner } from "../../src/agents/tirion-runner.ts";

export function write(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

export const BUGGY = `exports.refund = async (call) => {
  try {
    return { status: "SUCCESS", id: (await call()).id };
  } catch {
    return { status: "SUCCESS", id: "made_up" };
  }
};
`;
export const FIXED = BUGGY.replace('return { status: "SUCCESS", id: "made_up" };', 'return { status: "FAILED", id: null };');

export const BUG_TEST = `const test = require("node:test");
const assert = require("node:assert");
const { refund } = require("../pay.js");
test("a refused refund is reported as FAILED", async () => {
  const result = await refund(async () => { throw new Error("refused"); });
  assert.strictEqual(result.status, "FAILED");
});
`;

// A tiny stand-in for the target: one buggy source file and one passing test.
export async function makeTarget(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "target-"));
  write(dir, "src/pay.js", BUGGY);
  write(dir, "src/__tests__/existing.test.js", `const test = require("node:test");\ntest("works", () => {});\n`);
  write(dir, "package.json", "{}\n");
  await gitOk(dir, ["init", "--quiet", "-b", "main"]);
  await gitOk(dir, ["add", "--", "src/pay.js", "src/__tests__/existing.test.js", "package.json"]);
  await gitOk(dir, ["commit", "--quiet", "-m", "chore: start"]);
  return dir;
}

export function linkModules(from: string, to: string): void {
  symlinkSync(from, to, "dir");
}

export const usage = { inputTokens: 100, outputTokens: 10, costUsd: 0.001 };

// A fake model: each script entry edits the worktree the way a model would, or fails to finish.
export type Edit = (worktree: string) => void;
export function fakeRunner(script: Array<Edit | "fail" | { incomplete: Edit }>): TirionRunner & { requests: TirionRequest[] } {
  const requests: TirionRequest[] = [];
  const runner = (async (request: TirionRequest): Promise<TirionResult> => {
    requests.push(request);
    const step = script[requests.length - 1];
    if (step === undefined || step === "fail") return { ok: false, usable: false, exitCode: 143, finalText: "", usage, error: "timed out" };
    // Tirion's own completion check failed after the work was done.
    if (typeof step === "object") {
      step.incomplete(request.worktree);
      return { ok: false, usable: true, exitCode: 1, finalText: "", usage };
    }
    step(request.worktree);
    return { ok: true, usable: true, exitCode: 0, finalText: "done", usage };
  }) as TirionRunner & { requests: TirionRequest[] };
  runner.requests = requests;
  return runner;
}

export function fakePublisher(gate?: GateResult): Publisher & { calls: string[] } {
  const verdict: GateResult = gate ?? { status: "OK", detail: "gate passed" };
  const calls: string[] = [];
  return {
    calls,
    push: async (_worktree, branch) => void calls.push(`push ${branch}`),
    openPr: async ({ branch }) => (calls.push(`open ${branch}`), { number: 7, url: "https://github.com/example/target/pull/7" }),
    waitForGate: async ({ sha }) => (calls.push(`gate ${sha.slice(0, 7)}`), verdict),
    comment: async (_number, body) => void calls.push(`comment ${body.slice(0, 20)}`),
    closePr: async (number) => void calls.push(`close ${number}`),
    merge: async (number, sha) => void calls.push(`merge ${number} ${sha.slice(0, 7)}`),
  };
}

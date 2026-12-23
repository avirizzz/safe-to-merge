import assert from "node:assert/strict";
import { test } from "node:test";
import { addUsage, NO_USAGE, parseTirionResult, readNightConfig, tirionArgs } from "../../src/agents/tirion-runner.ts";

const full = {
  OPENROUTER_API_KEY: "placeholder-not-a-key",
  OMEGA_MODEL: "openrouter:some/model",
  SHIFT_BUDGET_USD: "2.50",
  TIRION_NIGHT_PROFILE: "night-profile",
  TIRION_NIGHT_MODEL: "some/model",
};

test("reads the night profile and model", () => {
  assert.deepEqual(readNightConfig(full), { profile: "night-profile", model: "some/model" });
});

test("refuses to start when a night setting is empty, naming it but never a value", () => {
  assert.throws(
    () => readNightConfig({ ...full, TIRION_NIGHT_MODEL: " ", OPENROUTER_API_KEY: undefined }),
    (error: Error) => /OPENROUTER_API_KEY, TIRION_NIGHT_MODEL/.test(error.message) && !error.message.includes("placeholder"),
  );
});

test("builds the headless call from the spec, with the night profile and model", () => {
  const args = tirionArgs({ profile: "p", model: "m" }, { worktree: "/w", prompt: "do it", label: "x" }, "/r.json", {});
  const pair = (flag: string) => args[args.indexOf(flag) + 1];
  assert.equal(pair("--cd"), "/w");
  assert.equal(pair("--mode"), "build");
  assert.equal(pair("--prompt-permission-mode"), "fail-on-ask");
  assert.equal(pair("--timeout"), "1200");
  assert.equal(pair("--max-model-requests"), "40");
  assert.equal(pair("--format"), "result-json");
  assert.equal(pair("--build-provider-profile"), "p");
  assert.equal(pair("--build-base-model"), "m");
  assert.equal(pair("--prompt"), "do it");
});

test("reads tokens and cost from a completed result", () => {
  const result = parseTirionResult(
    { outcome: { status: "completed" }, final_text: "OK", session_id: "sess_1", usage: { turn: { input_tokens: 12712, output_tokens: 18, estimated_usd_micros: 1784 } } },
    0,
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.usage, { inputTokens: 12712, outputTokens: 18, costUsd: 0.001784 });
  assert.equal(result.sessionId, "sess_1");
});

test("a failed or timed out run is not ok, and its error is scrubbed", () => {
  const failed = parseTirionResult({ outcome: { status: "failed" }, error: "bad for jo@example.com" }, 1);
  assert.equal(failed.ok, false);
  assert.equal(failed.error, "bad for [email]");
  assert.equal(parseTirionResult({ outcome: { status: "completed" } }, 143).ok, false);
  assert.deepEqual(parseTirionResult(undefined, 127).usage, NO_USAGE);
});

test("a run whose own completion check failed still left work to judge", () => {
  const incomplete = parseTirionResult({ outcome: { status: "incomplete", reason: "recovery_exhausted" }, final_text: "wrote it" }, 1);
  assert.equal(incomplete.ok, false);
  assert.equal(incomplete.usable, true);
  assert.equal(parseTirionResult({ outcome: { status: "completed" } }, 0).usable, true);
});

test("a timeout, a lost connection, a refusal or a failed start leaves nothing to judge", () => {
  const incomplete = { outcome: { status: "incomplete", reason: "recovery_exhausted" } };
  assert.equal(parseTirionResult(incomplete, 143).usable, false);
  assert.equal(parseTirionResult(incomplete, 75).usable, false);
  assert.equal(parseTirionResult({ outcome: { status: "incomplete", reason: "timeout" } }, 1).usable, false);
  assert.equal(parseTirionResult({ outcome: { status: "failed" }, error: "x" }, 1).usable, false);
  assert.equal(parseTirionResult(undefined, 127).usable, false);
});

test("adds usage", () => {
  assert.deepEqual(addUsage({ inputTokens: 1, outputTokens: 2, costUsd: 0.5 }, { inputTokens: 3, outputTokens: 4, costUsd: 0.25 }), {
    inputTokens: 4,
    outputTokens: 6,
    costUsd: 0.75,
  });
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewArgs, verifyReview } from "./review.ts";
import { rule, sourceFile } from "./ranking.ts";

const tool = "mcp__sonar_demo__show_rule";
const report = {
  outcome: { status: "completed" }, session_id: "sess_test",
  final_text: JSON.stringify({ rule, location: `${sourceFile}:1`, finding: "This no longer changes the caller's array in place", regression_check: "Assert the input itself is sorted" }),
};
const trace = (status = "success", key = rule) => [
  { type: "tool_call_started", data: { call_id: "demo-1", tool_name: tool, arguments: { key } } },
  { type: "tool_call_completed", data: { call_id: "demo-1", tool_name: tool, status } },
].map((event) => JSON.stringify(event)).join("\n");

test("opens only the read-only Sonar rule tool and never puts its token in argv", () => {
  const args = reviewArgs("/scratch", "example", "/scratch/result.json", { SONAR_DEMO_MCP_TOKEN: "not-a-real-token" });
  assert.ok(!args.join(" ").includes("not-a-real-token"));
  const config = JSON.parse(args[args.indexOf("--mcp-config") + 1] ?? "") as { sonar_demo: { enabled_tools: string[]; bearer_token_env_var: string; http_headers: Record<string, string> } };
  assert.deepEqual(config.sonar_demo.enabled_tools, ["show_rule"]);
  assert.equal(config.sonar_demo.bearer_token_env_var, "SONAR_DEMO_MCP_TOKEN");
  assert.equal(config.sonar_demo.http_headers["SONARQUBE_READ_ONLY"], "true");
  assert.ok(args.includes("ask") && args.includes("fail-on-ask"));
});

test("does not accept a model claim, denied tool call, or lookup for a different rule", () => {
  assert.throws(() => verifyReview(report, ""), /No successful SonarQube rule lookup/);
  assert.throws(() => verifyReview(report, trace("denied")), /No successful SonarQube rule lookup/);
  assert.throws(() => verifyReview(report, trace("success", `${rule}0`)), /No successful SonarQube rule lookup/);
  assert.throws(() => verifyReview({ ...report, final_text: "{}" }, trace()), /mismatched review evidence/);
  assert.equal(verifyReview(report, trace()).rule, rule);
});

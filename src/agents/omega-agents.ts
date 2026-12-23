import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { runAgent } from "@future-agi/omega-core";
import type { ModelProvider } from "@future-agi/omega-core";
import type { TirionUsage } from "./tirion-runner.ts";

export interface AgentDefinition {
  name: string;
  instructions: string;
}

export interface ModelAnswer {
  text: string;
  usage: TirionUsage;
}

// One call to a real Omega agent that has no tools. Tests hand it a provider that answers from a script.
export type AskModel = (agent: AgentDefinition, input: string) => Promise<ModelAnswer>;

// Omega keeps a key file in its home; a private one inside the ignored state folder keeps it off the user's home.
export function ensureOmegaHome(stateDir: string): void {
  process.env["OMEGA_HOME"] ??= resolve(stateDir, "omega-home");
  mkdirSync(process.env["OMEGA_HOME"], { recursive: true });
}

export interface OmegaAskOptions {
  stateDir: string;
  providers?: ModelProvider[];
  timeoutMs?: number;
}

export function createOmegaAsk(model: string, options: OmegaAskOptions): AskModel {
  return async (agent, input) => {
    ensureOmegaHome(options.stateDir);
    // The run's own usage total leaves out the cost OpenRouter reports, so each response is read as it arrives.
    let reportedCost = 0;
    const result = await runAgent({ name: agent.name, instructions: agent.instructions, model }, input, {
      ...(options.providers === undefined ? {} : { providers: options.providers }),
      run: {
        signal: AbortSignal.timeout(options.timeoutMs ?? 90_000),
        onModelResponse: (response) => void (reportedCost += response.usage?.providerReportedCost ?? response.usage?.costUsd ?? 0),
      },
    });
    const text = typeof result.content === "string" ? result.content.trim() : "";
    if (text === "") throw new Error(`${agent.name} got an empty answer from the model`);
    const usage = result.usage;
    return {
      text,
      usage: {
        inputTokens: usage?.inputTokens ?? 0,
        outputTokens: (usage?.outputTokens ?? 0) + (usage?.reasoningTokens ?? 0),
        costUsd: reportedCost > 0 ? reportedCost : (usage?.providerReportedCost ?? usage?.costUsd ?? 0),
      },
    };
  };
}

// Models wrap JSON in prose or code fences. Take the outermost braces.
export function parseJsonObject(text: string): Record<string, unknown> | undefined {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    const value: unknown = JSON.parse(text.slice(start, end + 1));
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

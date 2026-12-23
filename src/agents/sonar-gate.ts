import type { GateResult } from "./publisher.ts";

const API = "https://sonarcloud.io/api";

export type FetchJson = (url: string) => Promise<unknown>;

export interface GateOptions {
  projectKey: string;
  fetchJson?: FetchJson;
  sleep?: (ms: number) => Promise<void>;
  pollMs?: number;
  timeoutMs?: number;
}

interface PullRequestRow {
  key?: string;
  commit?: { sha?: string };
  status?: { qualityGateStatus?: string };
}

export type GateState = { state: "pending" } | { state: "done"; status: "OK" | "ERROR" };

// The gate counts only when its analysis is of exactly this commit, not an older push.
export function pickGate(list: unknown, prNumber: number, sha: string): GateState {
  const rows = ((list as { pullRequests?: PullRequestRow[] } | undefined)?.pullRequests ?? []) as PullRequestRow[];
  const row = rows.find((r) => r.key === String(prNumber));
  if (row?.commit?.sha !== sha) return { state: "pending" };
  const status = row.status?.qualityGateStatus;
  return status === "OK" || status === "ERROR" ? { state: "done", status } : { state: "pending" };
}

export const getJson: FetchJson = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  return response.json();
};

interface IssueRow {
  rule?: string;
  message?: string;
  component?: string;
  line?: number;
}

// The open issues of the pull request, best effort: the failed conditions alone already explain the gate.
async function openIssues(fetchJson: FetchJson, projectKey: string, prNumber: number): Promise<string[]> {
  try {
    const found = (await fetchJson(`${API}/issues/search?componentKeys=${encodeURIComponent(projectKey)}&pullRequest=${prNumber}&resolved=false&ps=10`)) as { issues?: IssueRow[] } | undefined;
    return (found?.issues ?? []).slice(0, 10).map((i) => `${i.rule ?? "issue"} in ${(i.component ?? "").split(":").slice(1).join(":")}${i.line === undefined ? "" : `:${i.line}`}: ${i.message ?? ""}`);
  } catch {
    return [];
  }
}

async function failedConditions(fetchJson: FetchJson, projectKey: string, prNumber: number): Promise<{ detail: string; issues: string[] }> {
  const status = (await fetchJson(`${API}/qualitygates/project_status?projectKey=${encodeURIComponent(projectKey)}&pullRequest=${prNumber}`)) as {
    projectStatus?: { conditions?: Array<{ status?: string; metricKey?: string; actualValue?: string }> };
  };
  const failed = (status.projectStatus?.conditions ?? []).filter((c) => c.status === "ERROR").map((c) => `${c.metricKey} is ${c.actualValue}`);
  return { detail: failed.length > 0 ? failed.join(", ") : "the gate reports an error", issues: await openIssues(fetchJson, projectKey, prNumber) };
}

export function createGateWaiter(options: GateOptions) {
  const fetchJson = options.fetchJson ?? getJson;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const pollMs = options.pollMs ?? 10_000;
  const timeoutMs = options.timeoutMs ?? 600_000;
  const url = (prNumber: number) => `https://sonarcloud.io/dashboard?id=${encodeURIComponent(options.projectKey)}&pullRequest=${prNumber}`;

  return async ({ prNumber, sha }: { prNumber: number; sha: string }): Promise<GateResult> => {
    for (let waited = 0; waited <= timeoutMs; waited += pollMs) {
      try {
        const list = await fetchJson(`${API}/project_pull_requests/list?project=${encodeURIComponent(options.projectKey)}`);
        const gate = pickGate(list, prNumber, sha);
        if (gate.state === "done") {
          if (gate.status === "OK") return { status: "OK", detail: "The SonarQube quality gate passed on this commit.", url: url(prNumber) };
          const { detail, issues } = await failedConditions(fetchJson, options.projectKey, prNumber);
          return { status: gate.status, detail, url: url(prNumber), ...(issues.length > 0 ? { issues } : {}) };
        }
      } catch {
        // A failed poll is tried again until the time is up.
      }
      await sleep(pollMs);
    }
    return { status: "TIMEOUT", detail: `no analysis of ${sha.slice(0, 7)} within ${Math.round(timeoutMs / 1000)} seconds`, url: url(prNumber) };
  };
}

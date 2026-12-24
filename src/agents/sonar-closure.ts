import type { FetchJson } from "./sonar-gate.ts";
import { getJson } from "./sonar-gate.ts";

const API = "https://sonarcloud.io/api";
const shaPattern = /^[a-f0-9]{40}$/;

type Analysis = { key: string; revision: string };
export type IssueClosure = {
  status: "fixed" | "still_open" | "not_fixed" | "pending" | "unavailable";
  detail: string;
  analyzedSha?: string;
};

type Issue = { key?: string; project?: string; status?: string; resolution?: string; issueStatus?: string };

export async function readIssueClosure(input: { project: string; issue: string; mergeSha: string }, deps: {
  containsMerge: (mergeSha: string, analyzedSha: string) => Promise<boolean>;
  fetchJson?: FetchJson;
}): Promise<IssueClosure> {
  const fetchJson = deps.fetchJson ?? getJson;
  const project = encodeURIComponent(input.project);
  const latest = async (): Promise<Analysis | undefined> => {
    const data = await fetchJson(`${API}/project_analyses/search?project=${project}&branch=main&ps=1`) as { analyses?: Analysis[] } | undefined;
    const analysis = data?.analyses?.[0];
    return typeof analysis?.key === "string" && shaPattern.test(analysis.revision) ? analysis : undefined;
  };
  if (!shaPattern.test(input.mergeSha)) return { status: "unavailable", detail: "No valid GitHub merge SHA" };
  try {
    const before = await latest();
    if (before === undefined) return { status: "unavailable", detail: "SonarQube returned no main analysis with a revision" };
    // Rebuilt from hex bytes so no other text from the API can reach a command.
    const analyzedSha = Buffer.from(before.revision, "hex").toString("hex");
    if (analyzedSha !== input.mergeSha && !(await deps.containsMerge(input.mergeSha, analyzedSha))) {
      return { status: "pending", detail: "Main analysis has not been verified to include the merge", analyzedSha };
    }
    const data = await fetchJson(`${API}/issues/search?componentKeys=${project}&branch=main&issues=${encodeURIComponent(input.issue)}&ps=1`) as { issues?: Issue[] } | undefined;
    const after = await latest();
    if (after?.key !== before.key || after.revision !== analyzedSha) return { status: "pending", detail: "Main analysis changed while reading the issue", analyzedSha };
    const issue = data?.issues?.find((row) => row.key === input.issue && row.project === input.project);
    if (issue === undefined) return { status: "unavailable", detail: "SonarQube did not return the original issue; absence is not a fix", analyzedSha };
    if (issue.issueStatus === "FIXED" || (!issue.issueStatus && issue.resolution === "FIXED" && (issue.status === "RESOLVED" || issue.status === "CLOSED"))) {
      return { status: "fixed", detail: "SonarQube marked the original issue fixed on analyzed main containing the merge", analyzedSha };
    }
    const status = issue.issueStatus ?? issue.status;
    if (status === "OPEN" || status === "REOPENED" || status === "CONFIRMED") return { status: "still_open", detail: `SonarQube still reports ${status}`, analyzedSha };
    if (status === "ACCEPTED" || status === "FALSE_POSITIVE" || status === "RESOLVED" || status === "CLOSED") return { status: "not_fixed", detail: `SonarQube reports ${status}, not a verified fix`, analyzedSha };
    return { status: "unavailable", detail: "SonarQube did not report a recognized issue status", analyzedSha };
  } catch {
    return { status: "unavailable", detail: "Could not verify the SonarQube issue and main revision" };
  }
}

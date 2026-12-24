import { getJson } from "./sonar-gate.ts";
import type { FetchJson } from "./sonar-gate.ts";
import type { FixJobSpec } from "./fix-spec.ts";
import { paymentBehavior } from "./order-behavior.ts";
import { isTestFile } from "./worktree.ts";

const API = "https://sonarcloud.io/api";

export type IssueKind = "vulnerability" | "hotspot" | "bug" | "smell";

export interface SonarIssue {
  key: string;
  rule: string;
  kind: IssueKind;
  severity: string;
  file: string;
  line?: number;
  message: string;
  // Set when two issue keys would give the same job ID.
  jobId?: string;
}

// Security first, then reliability, then maintainability.
const KIND_ORDER: IssueKind[] = ["vulnerability", "hotspot", "bug", "smell"];
const SEVERITY_ORDER = ["BLOCKER", "CRITICAL", "HIGH", "MAJOR", "MEDIUM", "MINOR", "LOW", "INFO"];
// Frontends have no tests, so they go last.
const isFrontend = (file: string): boolean => file.startsWith("frontend-");
const SOURCE = /\.(?:[cm]?js|jsx|ts|tsx)$/;

export function sortIssues(issues: SonarIssue[]): SonarIssue[] {
  const rank = (list: string[], value: string) => (list.includes(value) ? list.indexOf(value) : list.length);
  return [...issues].sort(
    (a, b) =>
      Number(isFrontend(a.file)) - Number(isFrontend(b.file)) ||
      rank(KIND_ORDER, a.kind) - rank(KIND_ORDER, b.kind) ||
      rank(SEVERITY_ORDER, a.severity) - rank(SEVERITY_ORDER, b.severity) ||
      a.file.localeCompare(b.file) ||
      (a.line ?? 0) - (b.line ?? 0),
  );
}

interface RawIssue { key?: string; rule?: string; type?: string; severity?: string; component?: string; line?: number; message?: string }
interface RawHotspot { key?: string; ruleKey?: string; vulnerabilityProbability?: string; component?: string; line?: number; message?: string }

function fileOf(component: string | undefined, projectKey: string): string | undefined {
  return component?.startsWith(`${projectKey}:`) ? component.slice(projectKey.length + 1) : undefined;
}

export function parseIssues(projectKey: string, issues: unknown, hotspots: unknown): SonarIssue[] {
  const found: SonarIssue[] = [];
  const add = (key: string | undefined, rule: string | undefined, kind: IssueKind, severity: string | undefined, component: string | undefined, line: number | undefined, message: string | undefined) => {
    const file = fileOf(component, projectKey);
    if (key === undefined || rule === undefined || file === undefined || !SOURCE.test(file) || isTestFile(file)) return;
    found.push({ key, rule, kind, severity: severity ?? "MAJOR", file, ...(line === undefined ? {} : { line }), message: message ?? rule });
  };
  for (const i of ((issues as { issues?: RawIssue[] } | undefined)?.issues ?? [])) {
    const kind: IssueKind = i.type === "VULNERABILITY" ? "vulnerability" : i.type === "BUG" ? "bug" : "smell";
    add(i.key, i.rule, kind, i.severity, i.component, i.line, i.message);
  }
  for (const h of ((hotspots as { hotspots?: RawHotspot[] } | undefined)?.hotspots ?? [])) add(h.key, h.ruleKey, "hotspot", h.vulnerabilityProbability, h.component, h.line, h.message);
  return sortIssues(found);
}

// Public project: no token needed to read its issues.
export async function listSonarIssues(projectKey: string, options: { fetchJson?: FetchJson; exists?: (file: string) => boolean } = {}): Promise<SonarIssue[]> {
  const fetchJson = options.fetchJson ?? getJson;
  const key = encodeURIComponent(projectKey);
  const issues = await fetchJson(`${API}/issues/search?componentKeys=${key}&resolved=false&types=VULNERABILITY,BUG,CODE_SMELL&ps=500`);
  const hotspots = await fetchJson(`${API}/hotspots/search?projectKey=${key}&status=TO_REVIEW&ps=500`);
  const exists = options.exists ?? (() => true);
  return parseIssues(projectKey, issues, hotspots).filter((i) => exists(i.file));
}

export const sonarJobId = (issue: SonarIssue): string => issue.jobId ?? `sonar-${issue.key.replace(/[^A-Za-z0-9]/g, "").slice(-10).toLowerCase()}`;

const DESCRIBE: Record<IssueKind, string> = {
  vulnerability: "security vulnerability",
  hotspot: "security hotspot: fix it if it is a real risk, otherwise make the code safer in the smallest way",
  bug: "reliability bug",
  smell: "maintainability issue",
};

export function sonarSpec(issue: SonarIssue, runId: string): FixJobSpec {
  const job = sonarJobId(issue);
  const where = `${issue.file}${issue.line === undefined ? "" : `:${issue.line}`}`;
  const title = `fix: resolve sonar ${issue.rule.toLowerCase()}`;
  const behavior = paymentBehavior(issue.file, issue.rule);
  return {
    job,
    // Unique per run.
    branch: `fix/${job}-${runId.slice(5)}`,
    sourceFile: issue.file,
    requireTest: false,
    ...(behavior === undefined ? {} : { behavior }),
    focus: issue.line === undefined ? {} : { line: issue.line },
    reported: [{ title: issue.message, detail: `${issue.rule}, severity ${issue.severity}: a ${DESCRIBE[issue.kind]} at ${where}` }],
    testPrompt: "",
    fixPrompt: () =>
      `SonarQube Cloud reports a ${DESCRIBE[issue.kind]} in this Node app.\nRule: ${issue.rule} (severity ${issue.severity})\nWhere: ${where}\nMessage: ${issue.message}\nFix only this issue, with the smallest change that keeps the behaviour the same. Change only ${issue.file}. Do not edit, add or delete any test, and do not add a dependency. Run node --test and confirm every test still passes.`,
    testCommitMessage: "",
    fixCommitMessage: title,
    prTitle: title,
    prBody: (commits) =>
      `## What changed\nOne SonarQube issue is fixed in \`${issue.file}\`: ${issue.message}\n\n## Why\nSonarQube Cloud reports it as a ${DESCRIBE[issue.kind]} (${issue.rule}, ${issue.severity}) at ${where}.\n\n## How it was checked\n- One fix commit, ${commits.fixCommit.slice(0, 7)}, which changes only \`${issue.file}\` and touches no test.\n- The Fire Marshal runs every test and waits for the SonarQube quality gate on the exact commit. Its result is added as a comment.\n- No keys or personal data in the diff.`,
  };
}

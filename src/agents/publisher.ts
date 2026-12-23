export interface PullRequest {
  number: number;
  url: string;
}

export interface GateResult {
  status: "OK" | "ERROR" | "TIMEOUT";
  detail: string;
  url?: string;
  // Open SonarQube issues on the pull request when the gate failed, so a retry can be told what to fix.
  issues?: string[];
}

// Everything the crew does on GitHub and SonarQube Cloud, so tests can use a fake one.
export interface Publisher {
  push(worktree: string, branch: string): Promise<void>;
  openPr(input: { branch: string; title: string; body: string }): Promise<PullRequest>;
  // Waits for the quality gate of the analysis of exactly this commit.
  waitForGate(input: { prNumber: number; sha: string }): Promise<GateResult>;
  comment(prNumber: number, body: string): Promise<void>;
  closePr(prNumber: number, comment: string): Promise<void>;
  merge(prNumber: number, sha: string): Promise<void>;
}

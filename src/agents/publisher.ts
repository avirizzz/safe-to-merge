export interface PullRequest {
  number: number;
  url: string;
}

export interface GateResult {
  status: "OK" | "ERROR" | "TIMEOUT";
  detail: string;
  url?: string;
  // Open issues on the PR, for the retry.
  issues?: string[];
}

export interface Publisher {
  push(worktree: string, branch: string): Promise<void>;
  openPr(input: { branch: string; title: string; body: string }): Promise<PullRequest>;
  waitForGate(input: { prNumber: number; sha: string }): Promise<GateResult>;
  comment(prNumber: number, body: string): Promise<void>;
  closePr(prNumber: number, comment: string): Promise<void>;
  merge(prNumber: number, sha: string): Promise<void>;
  mergedHead(prNumber: number): Promise<string | undefined>;
}

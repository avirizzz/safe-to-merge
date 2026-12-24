import { execFile } from "node:child_process";
import { scrub } from "../workflow/event-log.ts";
import { findBinary } from "./binaries.ts";
import { git } from "./git.ts";
import type { Publisher } from "./publisher.ts";
import { createGateWaiter } from "./sonar-gate.ts";
import type { GateOptions } from "./sonar-gate.ts";

export interface GithubConfig {
  repo: string;
  sonar: GateOptions;
}

export type GhRunner = (args: string[]) => Promise<string>;

const runGh: GhRunner = (args) =>
  new Promise((done, fail) => {
    execFile(findBinary("gh"), args, { maxBuffer: 10_000_000 }, (error, stdout, stderr) => {
      if (error === null) done(stdout);
      else fail(new Error(`gh ${args.slice(0, 2).join(" ")} failed: ${scrub(stderr.trim().slice(-300))}`));
    });
  });

// The crew never pushes to main.
const PROTECTED = new Set(["main", "master"]);
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

export function assertPushable(branch: string): void {
  if (PROTECTED.has(branch) || !BRANCH.test(branch) || branch.includes("..")) throw new Error(`Refusing to push the branch "${branch}"`);
}

export async function readMergeProof(repo: string, prNumber: number, gh: GhRunner = runGh): Promise<{ mergeSha: string; headSha: string } | undefined> {
  const pr = JSON.parse(await gh(["api", `repos/${repo}/pulls/${prNumber}`])) as { merged?: boolean; merge_commit_sha?: string; base?: { ref?: string } };
  const mergeSha = pr.merge_commit_sha;
  if (pr.merged !== true || pr.base?.ref !== "main" || typeof mergeSha !== "string" || !/^[a-f0-9]{40}$/.test(mergeSha)) return undefined;
  const commit = JSON.parse(await gh(["api", `repos/${repo}/commits/${mergeSha}`])) as { sha?: string; parents?: Array<{ sha?: string }> };
  // --merge creates a two-parent commit; its second parent is the merged PR head.
  const headSha = commit.parents?.length === 2 ? commit.parents[1]?.sha : undefined;
  return commit.sha === mergeSha && typeof headSha === "string" && /^[a-f0-9]{40}$/.test(headSha) ? { mergeSha, headSha } : undefined;
}

export async function compareContains(repo: string, ancestor: string, descendant: string, gh: GhRunner = runGh): Promise<boolean> {
  if (![ancestor, descendant].every((sha) => /^[a-f0-9]{40}$/.test(sha))) return false;
  const range = `${encodeURIComponent(ancestor)}...${encodeURIComponent(descendant)}`;
  const result = JSON.parse(await gh(["api", `repos/${repo}/compare/${range}`, "--jq", "{status, merge_base_commit: {sha: .merge_base_commit.sha}}"])) as { status?: string; merge_base_commit?: { sha?: string } };
  return (result.status === "ahead" || result.status === "identical") && result.merge_base_commit?.sha === ancestor;
}

export function createPublisher(config: GithubConfig, gh: GhRunner = runGh): Publisher {
  const remoteUrl = `https://github.com/${config.repo}.git`;
  const repo = ["--repo", config.repo];
  const waitForGate = createGateWaiter(config.sonar);

  return {
    async push(worktree, branch) {
      assertPushable(branch);
      const result = await git(worktree, ["push", remoteUrl, `refs/heads/${branch}:refs/heads/${branch}`]);
      if (result.code !== 0) throw new Error(`git push failed: ${scrub(result.stderr.trim().slice(-300))}`);
    },

    async openPr({ branch, title, body }) {
      assertPushable(branch);
      // A re-run step must not open a second PR.
      const open = JSON.parse(await gh(["pr", "list", ...repo, "--head", branch, "--state", "open", "--json", "number,url"])) as Array<{ number: number; url: string }>;
      const existing = open[0];
      if (existing !== undefined) return existing;
      const url = (await gh(["pr", "create", ...repo, "--base", "main", "--head", branch, "--title", scrub(title), "--body", scrub(body)])).trim();
      const number = Number(/\/pull\/(\d+)/.exec(url)?.[1]);
      if (!Number.isInteger(number)) throw new Error("gh did not return a pull request address");
      return { number, url };
    },

    waitForGate,

    async comment(prNumber, body) {
      await gh(["pr", "comment", String(prNumber), ...repo, "--body", scrub(body)]);
    },

    async closePr(prNumber, comment) {
      await gh(["pr", "close", String(prNumber), ...repo, "--comment", scrub(comment)]);
    },

    // Merge only the checked commit.
    async merge(prNumber, sha) {
      await gh(["pr", "merge", String(prNumber), ...repo, "--merge", "--delete-branch", "--match-head-commit", sha]);
    },

    async mergedHead(prNumber) {
      return (await readMergeProof(config.repo, prNumber, gh))?.headSha;
    },
  };
}

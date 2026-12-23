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

// Branches only. The crew never pushes to the branch that holds the released code.
const PROTECTED = new Set(["main", "master"]);
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

export function assertPushable(branch: string): void {
  if (PROTECTED.has(branch) || !BRANCH.test(branch) || branch.includes("..")) throw new Error(`Refusing to push the branch "${branch}"`);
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
      // A step that was killed and run again must not open a second pull request.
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

    // Pinned to the checked commit, so a later push cannot slip in between the check and the merge.
    async merge(prNumber, sha) {
      await gh(["pr", "merge", String(prNumber), ...repo, "--merge", "--delete-branch", "--match-head-commit", sha]);
    },
  };
}

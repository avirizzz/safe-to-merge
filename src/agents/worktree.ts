import { execFile } from "node:child_process";
import { existsSync, rmSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { gitOk } from "./git.ts";

// A fresh clone of the target on its own branch. Every attempt starts from one, because a step
// interrupted by a kill runs again. The target's node_modules is linked, not copied.
// linkModules:false gives the clone its own node_modules, which an update job needs because it
// installs other versions and must never change the linked one.
export async function prepareWorktree(sourceDir: string, worktree: string, branch: string, options: { linkModules?: boolean } = {}): Promise<string> {
  rmSync(worktree, { recursive: true, force: true });
  await gitOk(".", ["clone", "--quiet", "--no-hardlinks", sourceDir, worktree]);
  const modules = join(sourceDir, "node_modules");
  if (options.linkModules !== false && existsSync(modules)) symlinkSync(resolve(modules), join(worktree, "node_modules"), "dir");
  await gitOk(worktree, ["checkout", "--quiet", "-b", branch]);
  return (await gitOk(worktree, ["rev-parse", "HEAD"])).trim();
}

export async function resetWorktree(worktree: string): Promise<void> {
  await gitOk(worktree, ["reset", "--quiet", "--hard", "HEAD"]);
  await gitOk(worktree, ["clean", "--quiet", "-fd", "-e", "node_modules"]);
}

export interface Change {
  status: string;
  path: string;
}

export async function changedFiles(worktree: string): Promise<Change[]> {
  const out = await gitOk(worktree, ["status", "--porcelain=v1", "-uall", "-z"]);
  const entries = out.split("\0").filter(Boolean);
  const changes: Change[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i] as string;
    const status = entry.slice(0, 2).trim();
    changes.push({ status, path: entry.slice(3) });
    // A rename lists its old path next; both count as changed.
    if (status.startsWith("R") || status.startsWith("C")) changes.push({ status: "D", path: entries[(i += 1)] ?? "" });
  }
  return changes.filter((c) => c.path !== "node_modules");
}

export const isTestFile = (path: string): boolean => /(^|\/)__tests__\//.test(path) || /\.test\.[cm]?js$/.test(path);

export interface TestRun {
  code: number;
  tests: number;
  pass: number;
  fail: number;
  tail: string;
}

export function parseTap(output: string): Pick<TestRun, "tests" | "pass" | "fail"> {
  const count = (name: string) => Number(new RegExp(`^# ${name} (\\d+)`, "m").exec(output)?.[1] ?? 0);
  return { tests: count("tests"), pass: count("pass"), fail: count("fail") };
}

// Runs the target's own tests, all of them or the named files.
export function runTests(worktree: string, files: string[] = []): Promise<TestRun> {
  const env = { PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "", NODE_ENV: "test" };
  return new Promise((done) => {
    execFile(process.execPath, ["--test", "--test-reporter=tap", ...files], { cwd: worktree, env, timeout: 300_000, maxBuffer: 50_000_000 }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
      done({ code, ...parseTap(stdout), tail: `${stdout}${stderr}`.slice(-600) });
    });
  });
}

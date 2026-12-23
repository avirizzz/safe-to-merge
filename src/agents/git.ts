import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { scrub } from "../workflow/event-log.ts";
import { findBinary } from "./binaries.ts";

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

// The secret scan in .githooks runs on every crew commit and push, and no Git config is written.
const hooksPath = resolve(import.meta.dirname, "../../.githooks");
const identity = ["-c", "user.name=Safe to Merge crew", "-c", "user.email=crew@safe-to-merge.invalid", "-c", `core.hooksPath=${hooksPath}`];

export function git(cwd: string, args: string[]): Promise<GitResult> {
  return new Promise((done) => {
    execFile(findBinary("git"), [...identity, ...args], { cwd, maxBuffer: 20_000_000 }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
      done({ code, stdout, stderr });
    });
  });
}

export async function gitOk(cwd: string, args: string[]): Promise<string> {
  const result = await git(cwd, args);
  if (result.code !== 0) throw new Error(`git ${args[0] ?? ""} failed: ${scrub(result.stderr.trim().slice(-300))}`);
  return result.stdout;
}

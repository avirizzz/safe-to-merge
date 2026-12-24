import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { MedicJob, MedicOutcome } from "./medic.ts";
import { gitOk } from "./git.ts";
import { changedFiles } from "./worktree.ts";

export function saveMedicCheckpoint(path: string, sourceFile: string, outcome: MedicOutcome): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  const fd = openSync(tmp, "w", 0o600);
  try {
    writeFileSync(fd, JSON.stringify({ sourceFile, outcome }));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
}

export async function recoverMedicCheckpoint(job: MedicJob): Promise<MedicOutcome | undefined> {
  if (job.checkpoint === undefined) return undefined;
  let text: string;
  try {
    text = readFileSync(job.checkpoint, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
  const { sourceFile, outcome } = JSON.parse(text) as { sourceFile?: string; outcome?: MedicOutcome };
  const sha = /^[a-f0-9]{40}$/;
  if (sourceFile !== job.sourceFile || outcome?.branch !== job.branch || outcome.worktree !== job.worktree
      || !sha.test(outcome.baseSha) || !sha.test(outcome.fixCommit ?? "") || outcome.pr !== undefined
      || (job.requireTest !== false && !sha.test(outcome.testCommit ?? ""))
      || !Array.isArray(outcome.testFiles) || ![outcome.baselineTests, outcome.usage?.inputTokens, outcome.usage?.outputTokens, outcome.usage?.costUsd].every(Number.isFinite)) {
    throw new Error("Saved Medic checkpoint does not match the job");
  }
  const head = await gitOk(job.worktree, ["rev-parse", "HEAD"]);
  const branch = await gitOk(job.worktree, ["branch", "--show-current"]);
  if (head.trim() !== outcome.fixCommit || branch.trim() !== job.branch || (await changedFiles(job.worktree)).length !== 0) {
    throw new Error("Saved Medic candidate is no longer checked out cleanly");
  }
  return outcome;
}

import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Publisher } from "../agents/publisher.ts";

export type MergeDecision = { status: "confirmed" | "recovered" | "held"; detail: string };

function recordIntent(path: string, expected: string): boolean {
  mkdirSync(dirname(path), { recursive: true });
  let fd: number;
  try {
    fd = openSync(path, "wx", 0o600);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    if (readFileSync(path, "utf8") !== expected) throw new Error("Merge intent does not match this candidate", { cause: error });
    return false;
  }
  try {
    writeFileSync(fd, expected);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return true;
}

export async function mergeWithIntent(path: string, publisher: Publisher, number: number, sha: string): Promise<MergeDecision> {
  let fresh: boolean;
  try {
    fresh = recordIntent(path, `${JSON.stringify({ number, sha })}\n`);
  } catch {
    return { status: "held", detail: "Could not verify the saved merge intent; no merge requested" };
  }
  if (fresh) {
    try {
      await publisher.merge(number, sha);
      return { status: "confirmed", detail: "Merge succeeded for the checked head" };
    } catch {
      // The remote may have accepted the merge before the response was lost.
    }
  }
  try {
    if (await publisher.mergedHead(number) === sha) return { status: "recovered", detail: "Verified prior merge of the checked head; no duplicate requested" };
  } catch {
    return { status: "held", detail: "Could not read remote merge evidence; no duplicate requested" };
  }
  return { status: "held", detail: "No remote merge evidence for the checked head; no duplicate requested" };
}

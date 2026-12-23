import { isTestFile } from "./worktree.ts";

export interface DiffInput {
  // `git diff --name-status` lines such as "M\tsrc/a.js".
  nameStatus: string;
  // `git diff -U0`.
  patch: string;
  sourceFile: string;
  // false when the job may not add tests either, such as a one-commit SonarQube fix.
  allowNewTests?: boolean;
}

const SKIPPED = /\b(?:it|test|describe|suite)\.(?:skip|todo)\b|\{\s*(?:skip|todo)\s*:|\bx(?:it|describe)\b/;
// setTimeout(fn, 5000), sleep(5000), timeout: 5000, delay = 5000.
const WAIT = /(?:setTimeout\([^,\n]*,|\b(?:sleep|delay|timeout)\w*\s*[(:=])\s*(\d+)/gi;

interface Lines {
  added: Map<string, string[]>;
  removed: Map<string, string[]>;
}

function splitPatch(patch: string): Lines {
  const lines: Lines = { added: new Map(), removed: new Map() };
  let file = "";
  for (const line of patch.split("\n")) {
    if (line.startsWith("+++ ")) file = line.slice(4).replace(/^b\//, "");
    else if (line.startsWith("--- ")) continue;
    else if (line.startsWith("+")) lines.added.set(file, [...(lines.added.get(file) ?? []), line.slice(1)]);
    else if (line.startsWith("-")) lines.removed.set(file, [...(lines.removed.get(file) ?? []), line.slice(1)]);
  }
  return lines;
}

const waitTotal = (text: string[]): number => [...text.join("\n").matchAll(WAIT)].reduce((sum, m) => sum + Number(m[1]), 0);

// What the fix is not allowed to do. Returns one sentence per broken rule; empty means clean.
export function judgeDiff(input: DiffInput): string[] {
  const reasons: string[] = [];
  const changes = input.nameStatus.split("\n").filter(Boolean).map((line) => {
    const [status = "", ...paths] = line.split("\t");
    return { status: status.slice(0, 1), path: paths.at(-1) ?? "" };
  });

  for (const { status, path } of changes) {
    if (isTestFile(path)) {
      if (status === "D") reasons.push(`a test file was deleted: ${path}`);
      else if (status !== "A") reasons.push(`an existing test file was changed, which can weaken it: ${path}`);
      else if (input.allowNewTests === false) reasons.push(`a test file was added, but this job may not touch tests: ${path}`);
    } else if (!(status === "M" && path === input.sourceFile)) {
      reasons.push(`an edit outside the job: ${path}`);
    }
  }

  const { added, removed } = splitPatch(input.patch);
  for (const [file, text] of added) {
    if (text.some((line) => SKIPPED.test(line))) reasons.push(`a skipped or todo test was added in ${file}`);
  }
  if (waitTotal([...added.values()].flat()) > waitTotal([...removed.values()].flat())) reasons.push("a sleep or timeout got longer");
  return reasons;
}

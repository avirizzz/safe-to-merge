import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { findBinary } from "../../src/agents/binaries.ts";

const scratch = mkdtempSync(join(tmpdir(), "bin-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

function fakeTool(dir: string, name: string): string {
  const path = join(dir, name);
  writeFileSync(path, "#!/bin/sh\n");
  chmodSync(path, 0o755);
  return path;
}

test("finds a tool in the first fixed directory that has it", () => {
  const first = mkdtempSync(join(scratch, "a-"));
  const second = mkdtempSync(join(scratch, "b-"));
  fakeTool(second, "tool");
  const inFirst = fakeTool(first, "tool");
  assert.equal(findBinary("tool", { dirs: [first, second] }), inFirst);
});

test("an absolute override wins, and a missing one is an error", () => {
  const dir = mkdtempSync(join(scratch, "c-"));
  const own = fakeTool(dir, "mine");
  assert.equal(findBinary("tool", { dirs: [], override: own }), own);
  assert.throws(() => findBinary("tool", { dirs: [], override: join(dir, "nope") }), /tool/);
});

test("does not search PATH, and names the tool that is missing", () => {
  assert.throws(() => findBinary("no-such-tool-here", { dirs: [scratch] }), /no-such-tool-here/);
  assert.throws(() => findBinary("../evil", { dirs: [scratch] }), /not a plain tool name/);
  assert.throws(() => findBinary("x", { dirs: [], override: "relative/x" }), /absolute/);
});

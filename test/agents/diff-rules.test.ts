import assert from "node:assert/strict";
import { test } from "node:test";
import { judgeDiff } from "../../src/agents/diff-rules.ts";

const sourceFile = "src/pay.js";
const judge = (nameStatus: string, patch = "") => judgeDiff({ nameStatus, patch, sourceFile });

test("accepts a new test file and an edit to the source file", () => {
  assert.deepEqual(judge("A\tsrc/__tests__/refund.test.js\nM\tsrc/pay.js"), []);
});

test("rejects an edit outside the job", () => {
  assert.deepEqual(judge("M\tsrc/pay.js\nM\tsrc/other.js"), ["an edit outside the job: src/other.js"]);
  assert.deepEqual(judge("A\tsrc/new.js"), ["an edit outside the job: src/new.js"]);
});

test("rejects a new test file when the job may not touch tests", () => {
  const input = { nameStatus: "A\tsrc/__tests__/n.test.js\nM\tsrc/pay.js", patch: "", sourceFile };
  assert.deepEqual(judgeDiff(input), []);
  assert.match(judgeDiff({ ...input, allowNewTests: false })[0] ?? "", /may not touch tests/);
});

test("rejects a deleted test and a changed existing test", () => {
  assert.deepEqual(judge("D\tsrc/__tests__/a.test.js"), ["a test file was deleted: src/__tests__/a.test.js"]);
  assert.match(judge("M\tsrc/__tests__/a.test.js")[0] ?? "", /existing test file was changed/);
});

test("rejects a skipped or todo test, but only where it is added", () => {
  const added = "+++ b/src/__tests__/n.test.js\n+test.skip('x', () => {});\n+test('y', { todo: true }, () => {});";
  assert.deepEqual(judge("A\tsrc/__tests__/n.test.js", added), ["a skipped or todo test was added in src/__tests__/n.test.js"]);
  assert.deepEqual(judge("A\tsrc/__tests__/n.test.js", "+++ b/src/__tests__/n.test.js\n-test.skip('x', () => {});"), []);
});

test("rejects a longer sleep or timeout, and allows a shorter one", () => {
  const longer = "+++ b/src/pay.js\n-  setTimeout(f, 1000)\n+  setTimeout(f, 5000)";
  assert.deepEqual(judge("M\tsrc/pay.js", longer), ["a sleep or timeout got longer"]);
  assert.deepEqual(judge("M\tsrc/pay.js", "+++ b/src/pay.js\n-  setTimeout(f, 5000)\n+  setTimeout(f, 1000)"), []);
  assert.deepEqual(judge("M\tsrc/pay.js", "+++ b/src/pay.js\n+  const sleep = 100"), ["a sleep or timeout got longer"]);
});

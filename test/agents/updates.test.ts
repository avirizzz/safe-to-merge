import assert from "node:assert/strict";
import { test } from "node:test";
import { compareVersions, differences, drillSentence, releasesBetween, runUpdateCheck } from "../../src/agents/updates.ts";
import type { UpdateProbe, VersionCheck } from "../../src/agents/updates.ts";
import type { DrillResult } from "../../src/drills/run-drill.ts";

const good: VersionCheck = { tests: { ok: true, tests: 66, fail: 0 } };
const drillOf = (text: string): VersionCheck => ({ ...good, drill: { ok: "same", error: text } });

// A fake library whose releases and checks are given by a table.
function fakeProbe(table: Record<string, VersionCheck>, covered: boolean, releases = ["1.1.0", "1.2.0", "1.3.0", "2.0.0"]): UpdateProbe & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    covered: () => covered,
    versions: async () => ({ installed: "1.0.0", latest: releases.at(-1) as string, between: releases }),
    check: async (_lib, version) => (asked.push(version), table[version] ?? good),
  };
}

test("sorts versions and lists the stable releases between the installed and the latest", () => {
  assert.ok(compareVersions("1.10.0", "1.9.9") > 0);
  assert.deepEqual(releasesBetween(["1.0.0", "1.1.0", "1.2.0-beta.1", "2.0.0", "2.1.0", "1.5.0"], "1.0.0", "2.0.0"), ["1.1.0", "1.5.0", "2.0.0"]);
  assert.deepEqual(releasesBetween([], "1.0.0", "1.2.0"), ["1.2.0"]);
});

test("describes a drill in words that match only when the behaviour matches", () => {
  const base = { condition: "error", call: { name: "x", args: [] }, requests: [{ method: "POST", path: "/", body: 1, at: 1 }], refunds: [], timedOut: false, exitCode: 0, waitMs: 1, stderrTail: "", outcome: undefined } as DrillResult;
  const invented = { ...base, outcome: { ok: true, result: { status: "SUCCESS", refundId: "rfnd_SIM_1" } } } as DrillResult;
  const failed = { ...base, outcome: { ok: true, result: { status: "FAILED", refundId: null } } } as DrillResult;
  assert.equal(drillSentence(invented), "returned SUCCESS with a made-up refund id; 1 request(s) sent, 0 refund(s) issued");
  assert.notEqual(drillSentence(invented), drillSentence(failed));
  assert.deepEqual(differences(drillOf("a"), drillOf("b")), ["error: a -> b"]);
});

test("already on the latest release needs no checks", async () => {
  const probe = fakeProbe({}, false);
  probe.versions = async () => ({ installed: "2.0.0", latest: "2.0.0", between: [] });
  assert.equal((await runUpdateCheck("lib", probe)).verdict, "current");
  assert.deepEqual(probe.asked, []);
});

test("tests pass but no drill covers the library: never called safe", async () => {
  const result = await runUpdateCheck("lib", fakeProbe({}, false));
  assert.equal(result.verdict, "unchecked");
  assert.equal(result.summary, "tests pass, behaviour not checked");
});

test("tests pass and the drills match: safe, with the drill count", async () => {
  const same = drillOf("same");
  const result = await runUpdateCheck("lib", fakeProbe({ "1.0.0": same, "2.0.0": same }, true));
  assert.equal(result.verdict, "safe_checked");
  assert.match(result.summary, /2 drills match/);
});

test("a drill that differs on the latest release is found in the first release that shows it", async () => {
  const probe = fakeProbe({ "1.0.0": drillOf("same"), "1.1.0": drillOf("same"), "1.2.0": drillOf("same"), "1.3.0": drillOf("changed"), "2.0.0": drillOf("changed") }, true);
  const result = await runUpdateCheck("lib", probe);
  assert.equal(result.verdict, "behaviour_changed");
  assert.equal(result.firstChange, "1.3.0");
  assert.deepEqual(result.differences, ["error: same -> changed"]);
  assert.ok(probe.asked.length <= 5, `asked ${probe.asked.join(",")}`);
});

test("failing tests on the latest release are traced to the first failing release", async () => {
  const broken: VersionCheck = { tests: { ok: false, tests: 66, fail: 3 } };
  const result = await runUpdateCheck("lib", fakeProbe({ "1.2.0": broken, "1.3.0": broken, "2.0.0": broken }, false));
  assert.equal(result.verdict, "tests_fail");
  assert.equal(result.firstChange, "1.2.0");
  assert.match(result.summary, /3 tests fail on 2\.0\.0/);
});

test("an install that fails is reported and not searched, and tests that already fail stop the check", async () => {
  const failed = await runUpdateCheck("lib", fakeProbe({ "2.0.0": { installError: "ERESOLVE", tests: { ok: false, tests: 0, fail: 0 } } }, false));
  assert.equal(failed.verdict, "install_failed");
  assert.deepEqual(failed.releasesChecked, ["2.0.0"]);
  const already = await runUpdateCheck("lib", fakeProbe({ "1.0.0": { tests: { ok: false, tests: 66, fail: 1 } } }, false));
  assert.equal(already.verdict, "tests_fail");
  assert.match(already.summary, /already fail/);
});

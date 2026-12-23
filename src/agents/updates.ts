import type { DrillResult } from "../drills/run-drill.ts";

export type UpdateVerdict = "current" | "safe_checked" | "unchecked" | "behaviour_changed" | "tests_fail" | "install_failed";

export interface VersionCheck {
  installError?: string;
  tests: { ok: boolean; tests: number; fail: number };
  // What each condition's drill did, as a sentence. Present only when a drill covers the library.
  drill?: Record<string, string>;
}

export interface UpdateProbe {
  // `between`: the stable releases after the installed one, up to the latest, oldest first.
  versions(lib: string): Promise<{ installed: string; latest: string; between: string[] }>;
  check(lib: string, version: string): Promise<VersionCheck>;
  covered(lib: string): boolean;
}

export interface UpdateResult {
  lib: string;
  installed: string;
  latest: string;
  verdict: UpdateVerdict;
  summary: string;
  differences: string[];
  releasesChecked: string[];
  firstChange?: string;
}

export const isStable = (version: string): boolean => /^\d+\.\d+\.\d+$/.test(version);

export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function releasesBetween(all: string[], installed: string, latest: string): string[] {
  const between = all.filter((v) => isStable(v) && compareVersions(v, installed) > 0 && compareVersions(v, latest) <= 0);
  return [...new Set([...between, latest])].sort(compareVersions);
}

// Same drill, same sentence: the behaviour did not change.
export function drillSentence(drill: DrillResult): string {
  const r = drill.outcome?.result as { status?: unknown; refundId?: unknown } | undefined;
  const state = drill.timedOut ? "timed out" : drill.outcome === undefined ? "gave no outcome" : drill.outcome.ok ? `returned ${String(r?.status)}` : "threw";
  const id = typeof r?.refundId === "string" ? (drill.refunds.some((x) => x.id === r.refundId) ? "a real refund id" : "a made-up refund id") : "no refund id";
  return `${state} with ${id}; ${drill.requests.length} request(s) sent, ${drill.refunds.length} refund(s) issued`;
}

export function differences(before: VersionCheck, after: VersionCheck): string[] {
  const a = before.drill ?? {};
  const b = after.drill ?? {};
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((c) => a[c] !== b[c]).map((c) => `${c}: ${a[c] ?? "not run"} -> ${b[c] ?? "not run"}`);
}

export async function runUpdateCheck(lib: string, probe: UpdateProbe): Promise<UpdateResult> {
  const { installed, latest, between } = await probe.versions(lib);
  const result = (verdict: UpdateVerdict, summary: string, rest: Partial<UpdateResult> = {}): UpdateResult => ({ lib, installed, latest, verdict, summary, differences: [], releasesChecked: [], ...rest });
  if (installed === latest) return result("current", "already on the latest release");

  const covered = probe.covered(lib);
  const before = await probe.check(lib, installed);
  if (before.installError !== undefined) return result("install_failed", `could not install ${installed}: ${before.installError}`);
  if (!before.tests.ok) return result("tests_fail", `the tests already fail on ${installed}, before the update`);

  const after = await probe.check(lib, latest);
  if (after.installError !== undefined) return result("install_failed", `could not install ${latest}: ${after.installError}`, { releasesChecked: [latest] });
  const diff = covered ? differences(before, after) : [];
  if (after.tests.ok && diff.length === 0) {
    return covered
      ? result("safe_checked", `tests pass and ${Object.keys(after.drill ?? {}).length} drills match on ${installed} and ${latest}`, { releasesChecked: [latest] })
      : result("unchecked", "tests pass, behaviour not checked", { releasesChecked: [latest] });
  }

  // Something changed. Step through the releases in between, halving the range, to find the first one.
  const releases = [...between.filter((v) => v !== latest), latest];
  const checked = [latest];
  const isBad = (c: VersionCheck) => c.installError === undefined && (!c.tests.ok || (covered && differences(before, c).length > 0));
  let lo = 0;
  let hi = releases.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const version = releases[mid] as string;
    checked.push(version);
    if (isBad(await probe.check(lib, version))) hi = mid;
    else lo = mid + 1;
  }
  const firstChange = releases[lo] as string;
  const what = after.tests.ok ? `behaviour changed under ${diff.length} drill condition(s)` : `${after.tests.fail} tests fail`;
  return result(after.tests.ok ? "behaviour_changed" : "tests_fail", `${what} on ${latest}; the first release that shows it is ${firstChange}`, { differences: diff, releasesChecked: checked, firstChange });
}

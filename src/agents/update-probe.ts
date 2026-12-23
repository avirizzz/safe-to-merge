import { execFile } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { ALL_CONDITIONS, REFUND_CALL } from "./arsonist.ts";
import { findBinary } from "./binaries.ts";
import { drillSentence, releasesBetween } from "./updates.ts";
import type { UpdateProbe, VersionCheck } from "./updates.ts";
import { runDrill } from "../drills/run-drill.ts";
import { prepareWorktree, runTests } from "./worktree.ts";

// The ten libraries of the update queue, backend first. The frontends have no tests, so they are not here.
export const UPDATE_LIBS = ["@ai-sdk/anthropic", "@ai-sdk/google", "@supabase/supabase-js", "ai", "csv-parse", "dotenv", "express", "pdfkit", "razorpay", "zod"];
// Only the payment SDK has a drill. Everything else is tests only, and says so.
export const DRILL_LIBS: ReadonlySet<string> = new Set(["razorpay"]);

export type Npm = (args: string[], cwd: string) => Promise<{ code: number; stdout: string; stderr: string }>;

const runNpm: Npm = (args, cwd) =>
  new Promise((done) => {
    const nodeDir = dirname(process.execPath);
    const env = { PATH: `${nodeDir}:/usr/bin:/bin`, HOME: process.env["HOME"] ?? "" };
    execFile(findBinary("npm", { dirs: [nodeDir] }), args, { cwd, env, timeout: 600_000, maxBuffer: 50_000_000 }, (error, stdout, stderr) => {
      done({ code: error === null ? 0 : typeof error.code === "number" ? error.code : 1, stdout, stderr });
    });
  });

const slug = (lib: string): string => lib.replace(/^@/, "").replace(/[^A-Za-z0-9]+/g, "-");

export interface ProbeOptions {
  targetDir: string;
  // Where the update clones live, such as .worktrees.
  root: string;
  npm?: Npm;
  covered?: ReadonlySet<string>;
}

export function createUpdateProbe(options: ProbeOptions): UpdateProbe & { cleanup(lib: string): void } {
  const npm = options.npm ?? runNpm;
  const covered = options.covered ?? DRILL_LIBS;
  const dirOf = (lib: string) => join(options.root, `update-${slug(lib)}`);
  const ready = new Map<string, Promise<void>>();
  const current = new Map<string, string>();
  const installedIn = (lib: string) => (JSON.parse(readFileSync(join(dirOf(lib), "node_modules", lib, "package.json"), "utf8")) as { version: string }).version;

  // A clone of its own with its own `npm ci`, never the linked node_modules of the Medic's worktrees.
  const ensure = (lib: string): Promise<void> => {
    const found = ready.get(lib);
    if (found !== undefined) return found;
    const made = (async () => {
      const dir = dirOf(lib);
      await prepareWorktree(options.targetDir, dir, `update/${slug(lib)}`, { linkModules: false });
      const ci = await npm(["ci", "--ignore-scripts", "--no-audit", "--no-fund"], dir);
      if (ci.code !== 0) throw new Error(`npm ci failed in the clone for ${lib}: ${ci.stderr.slice(-200)}`);
      current.set(lib, installedIn(lib));
    })();
    ready.set(lib, made);
    return made;
  };

  return {
    covered: (lib) => covered.has(lib),

    async versions(lib) {
      await ensure(lib);
      const dir = dirOf(lib);
      const installed = installedIn(lib);
      const latest = (await npm(["view", lib, "version"], dir)).stdout.trim();
      const listed = JSON.parse((await npm(["view", lib, "versions", "--json"], dir)).stdout || "[]") as string | string[];
      return { installed, latest, between: releasesBetween(Array.isArray(listed) ? listed : [listed], installed, latest) };
    },

    async check(lib, version): Promise<VersionCheck> {
      await ensure(lib);
      const dir = dirOf(lib);
      if (current.get(lib) !== version) {
        const install = await npm(["install", "--no-save", "--ignore-scripts", "--no-audit", "--no-fund", `${lib}@${version}`], dir);
        if (install.code !== 0) return { installError: install.stderr.trim().split("\n").slice(-2).join(" ").slice(0, 200), tests: { ok: false, tests: 0, fail: 0 } };
        current.set(lib, version);
      }
      const run = await runTests(dir);
      const check: VersionCheck = { tests: { ok: run.code === 0 && run.fail === 0 && run.tests > 0, tests: run.tests, fail: run.fail } };
      if (covered.has(lib)) {
        const drill: Record<string, string> = {};
        for (const condition of ALL_CONDITIONS) drill[condition] = drillSentence(await runDrill({ condition, call: REFUND_CALL, targetDir: dir }));
        check.drill = drill;
      }
      return check;
    },

    cleanup(lib) {
      ready.delete(lib);
      current.delete(lib);
      rmSync(dirOf(lib), { recursive: true, force: true });
    },
  };
}

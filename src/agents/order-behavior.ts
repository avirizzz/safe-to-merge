import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const orderChecksFile = "src/services/shared/orderChecks.js";
const checker = fileURLToPath(new URL("./order-behavior.cjs", import.meta.url));

export interface BehaviorCheck {
  id: string;
  verify(worktree: string): Promise<{ pass: boolean; detail: string }>;
}

function contract(id: string, file: string, passed: string, failed: string, check = id, member?: string): BehaviorCheck {
  return { id, verify: (worktree) => new Promise((resolve, reject) => {
    const candidate = join(realpathSync(worktree), file);
    if (realpathSync(candidate) !== candidate) return reject(new Error("The check requires an ordinary source file"));
    const args = ["--permission", `--allow-fs-read=${checker}`, `--allow-fs-read=${candidate}`, checker, candidate, check];
    if (member !== undefined) args.push(member);
    execFile(process.execPath, args,
      { env: {}, timeout: 5_000, maxBuffer: 16_384 }, (error, stdout) => {
        if (error !== null) return reject(new Error("Behavior check could not run", { cause: error }));
        if (stdout === "pass\n") return resolve({ pass: true, detail: passed });
        if (stdout === "fail\n") return resolve({ pass: false, detail: failed });
        reject(new Error("Behavior check returned an unexpected result"));
      });
  }) };
}

type Operation = "total" | "count" | "completion";

// Each shared checks module names its helpers after itself.
const CHECKS_MODULE = /^src\/services\/shared\/([a-z]+)Checks\.js$/;
const OPERATIONS = new Map<string, Operation>([["javascript:S2757", "total"], ["javascript:S2123", "count"], ["javascript:S905", "completion"]]);
const HELPERS: Record<Operation, { name: (domain: string) => string; passed: string; failed: string }> = {
  total: { name: (domain) => `sum${domain}Rows`, passed: "sums all amounts, including zero and negative values", failed: "must sum rows, not overwrite the running total" },
  count: { name: (domain) => `count${domain}Rows`, passed: "counts every present row and ignores gaps", failed: "must count every present row and ignore gaps" },
  completion: { name: (domain) => `mark${domain}Done`, passed: "updates the caller's entry in place and returns it", failed: "must set entry.status to done and return the same entry" },
};

function sharedContract(domain: string, operation: Operation): BehaviorCheck {
  const helper = HELPERS[operation];
  const member = helper.name(`${domain.charAt(0).toUpperCase()}${domain.slice(1)}`);
  return contract(`${domain}-${operation}`, `src/services/shared/${domain}Checks.js`, `${member} ${helper.passed}`, `${member} ${helper.failed}`, operation, member);
}

export const orderCompletion = sharedContract("order", "completion");
const payoutMatch = contract("payout-match", "src/services/shared/payoutRules.js", "matches a payout beyond the first row and returns null when absent", "firstPayoutMatch must search past the first row and return null when the ID is absent");

export function paymentBehavior(file: string, rule: string): BehaviorCheck | undefined {
  if (file === "src/services/shared/payoutRules.js" && rule === "javascript:S1751") return payoutMatch;
  const domain = CHECKS_MODULE.exec(file)?.[1];
  const operation = OPERATIONS.get(rule);
  return domain === undefined || operation === undefined ? undefined : sharedContract(domain, operation);
}

export function paymentBehaviors(file: string): ReadonlyMap<string, BehaviorCheck> {
  const checks = new Map<string, BehaviorCheck>();
  for (const rule of [...OPERATIONS.keys(), "javascript:S1751"]) {
    const check = paymentBehavior(file, rule);
    if (check !== undefined) checks.set(rule, check);
  }
  return checks;
}

import { orderChecksFile, orderCompletion } from "../../src/agents/order-behavior.ts";

const orderModule = (statement: string) => `function markOrderDone(entry) {
${statement}  return entry;
}
module.exports = { markOrderDone };
`;

export const audit = {
  sourceFile: orderChecksFile,
  rule: "javascript:S905",
  baseline: orderModule("  entry.status == 'done';\n"),
  rejectedPatch: orderModule(""),
  repair: orderModule("  entry.status = 'done';\n"),
  baselineFailure: "markOrderDone must set entry.status to done and return the same entry",
  finding: "The comparison discards its result instead of updating the order.",
  smokeTest: `const entry = { status: 'pending' }; assert.equal(target.markOrderDone(entry), entry);`,
  verify: orderCompletion.verify,
  historical: {
    pr: 26, parent: "17fed1044865faaf98e4f841acfb833427ff560a",
    head: "bda92894a1f2cb796f8cf6de5b24b44164cf4906", gate: "OK", tests: 68,
    result: "runs/2026-12-23-shift1/results/sonar-ttto6wpv1v.json",
  },
};

export const rule = "javascript:S2871";
export const sourceFile = "src/ranking.cjs";
export const baseline = "exports.rank = (values) => values.sort();\n";
export const goodPatch = "exports.rank = (values) => values.sort((a, b) => a - b);\n";
export const badPatch = "exports.rank = (values) => values.toSorted((a, b) => a - b);\n";

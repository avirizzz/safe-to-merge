import { runArsonist } from "./arsonist.ts";

const date = process.argv[2] ?? new Date().toISOString().slice(0, 10);
const report = await runArsonist({ date, runsDir: "runs" });

console.log(`${report.drills} drills, ${report.findings.length} finding(s). Events: ${report.eventsPath}`);
for (const finding of report.findings) console.log(`- [${finding.check}] ${finding.title}. Shown under: ${finding.conditions.join(", ")}`);

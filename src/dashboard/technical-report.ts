import { scrub } from "../workflow/event-log.ts";
import { textPdf } from "../report/text-pdf.ts";
import { runBrief } from "./brief.ts";
import { neutralFindingText } from "./display.ts";
import { evidenceHref, readArtifact } from "./evidence.ts";
import type { snapshot } from "./recording.ts";

type View = ReturnType<typeof snapshot>;
const clean = (text: string) => neutralFindingText(scrub(text));

function* sections(view: View, folder: string): Iterable<readonly [string, string]> {
  const { run, counts, shift, cost, events } = view;
  yield ["Run summary", clean([`Run: ${run}`, `Outcome: ${shift.endReason ?? "Single job finished"}`, runBrief(view).headline,
    `Jobs finished: ${counts.jobs}${shift.total === null ? "" : ` / ${shift.total}`}`, `Proven findings: ${counts.bugs}; merged: ${counts.fixes}; rejected: ${counts.rejected}; parked: ${counts.parked}`,
    `Model cost: ${cost === null ? "not recorded" : `$${cost.toFixed(6)}`}`].join("\n"))];
  yield ["Agent events (events.jsonl)", events.map((event) => clean(JSON.stringify(event))).join("\n") || "No entries were saved."];
  yield ["Shift log (shift.log)", clean(shift.log) || "No entries were saved."];
  yield ["Machine telemetry (guard.log)", clean(shift.guardLog) || "No entries were saved."];
  const paths = new Set<string>();
  for (const e of events) for (const proof of e.evidence) {
    const href = evidenceHref(run, proof);
    if (href?.startsWith("/evidence/") === true) paths.add(href.slice("/evidence".length));
  }
  for (const path of paths) {
    const artifact = readArtifact(folder, run, path, events);
    yield [clean(`Evidence: ${path.slice(1)}`), artifact === undefined ? "This evidence file was not saved with the run." : clean(artifact)];
  }
}

export function technicalReport(view: View, folder: string): Buffer {
  return textPdf("Safe to Merge | Technical report", sections(view, folder));
}

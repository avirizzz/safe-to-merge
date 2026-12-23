import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Evidence, LoggedEvent } from "../workflow/event-log.ts";

const target = "https://github.com/avirizzz/payzorray-target";
const codeRef = /^((?:[\w-]+\/)*[\w.-]+\.[\w-]+)(?::([1-9]\d*))?$/;
const sha = /^[a-f0-9]{7,40}$/;
const artifactPath = /^\/(drills|results)\/([A-Za-z0-9_-]+\.json)$/;

export function evidenceHref(run: string, evidence: Evidence): string | undefined {
  const { ref, kind } = evidence;
  const prefix = `runs/${run}`;
  if ((kind === "drill" || kind === "test") && ref.startsWith(`${prefix}/`) && artifactPath.test(ref.slice(prefix.length))) return `/evidence${ref.slice(prefix.length)}`;
  if ((kind === "commit" || kind === "test") && sha.test(ref)) return `${target}/commit/${ref}`;
  if (kind === "code" || kind === "test") {
    const href = sourceHref(ref);
    if (href !== undefined) return href;
  }
  if (kind === "pr" || kind === "sonar" || kind === "code" || kind === "commit") {
    const url = URL.parse(ref);
    if (url?.protocol === "https:" && url.port === "" && url.username === "" && url.password === "" && ["github.com", "sonarcloud.io"].includes(url.hostname)) return url.href;
  }
  return undefined;
}

export function sourceHref(ref: string, commit?: string): string | undefined {
  const file = codeRef.exec(ref);
  if (file?.[1] === undefined) return undefined;
  const revision = commit !== undefined && sha.test(commit) ? commit : "main";
  return `${target}/blob/${revision}/${file[1]}${file[2] === undefined ? "" : `#L${file[2]}`}`;
}

export function changeHref(evidence: Evidence): string | undefined {
  if (evidence.kind === "commit" && sha.test(evidence.ref)) return `${target}/commit/${evidence.ref}`;
  if (evidence.kind === "pr" && evidence.ref.startsWith(`${target}/pull/`) && /^\d+$/.test(evidence.ref.slice(`${target}/pull/`.length))) return `${evidence.ref}/files`;
  return undefined;
}

export function readArtifact(folder: string, run: string, path: string, events: LoggedEvent[]): string | undefined {
  if (!events.some((e) => e.evidence.some((p) => evidenceHref(run, p) === `/evidence${path}`))) return undefined;
  const subdir = path.startsWith("/drills/") ? "drills" : "results";
  const directory = join(folder, subdir);
  try {
    if (!lstatSync(folder).isDirectory() || !lstatSync(directory).isDirectory()) return undefined;
    // Treat the URL as a lookup key, never as a filesystem path.
    const entry = readdirSync(directory, { withFileTypes: true }).find((e) => e.isFile() && path === `/${subdir}/${e.name}`);
    return entry === undefined ? undefined : readFileSync(join(directory, entry.name), "utf8");
  } catch {
    return undefined;
  }
}

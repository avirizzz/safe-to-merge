import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Evidence, LoggedEvent } from "../workflow/event-log.ts";

const target = "https://github.com/avirizzz/payzorray-target";
const artifactPath = /^\/(drills|results)\/([A-Za-z0-9_-]+\.json)$/;

export function evidenceHref(run: string, evidence: Evidence): string | undefined {
  const { ref, kind } = evidence;
  const prefix = `runs/${run}`;
  if ((kind === "drill" || kind === "test") && ref.startsWith(`${prefix}/`) && artifactPath.test(ref.slice(prefix.length))) return `/evidence${ref.slice(prefix.length)}`;
  if ((kind === "commit" || kind === "test") && /^[a-f0-9]{7,40}$/.test(ref)) return `${target}/commit/${ref}`;
  if (kind === "code" || kind === "test") {
    const file = /^((?:[\w-]+\/)*[\w.-]+\.[\w-]+)(?::([1-9]\d*))?$/.exec(ref);
    if (file?.[1] !== undefined) return `${target}/blob/main/${file[1]}${file[2] === undefined ? "" : `#L${file[2]}`}`;
  }
  if (kind === "pr" || kind === "sonar" || kind === "code" || kind === "commit") {
    const url = URL.parse(ref);
    if (url?.protocol === "https:" && url.port === "" && url.username === "" && url.password === "" && ["github.com", "sonarcloud.io"].includes(url.hostname)) return url.href;
  }
  return undefined;
}

export function readArtifact(folder: string, run: string, path: string, events: LoggedEvent[]): string | undefined {
  const match = artifactPath.exec(path);
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  if (!events.some((e) => e.evidence.some((p) => evidenceHref(run, p) === `/evidence${path}`))) return undefined;
  const directory = join(folder, match[1]);
  const file = join(directory, match[2]);
  try {
    if (!lstatSync(folder).isDirectory() || !lstatSync(directory).isDirectory() || !lstatSync(file).isFile()) return undefined;
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

import { isIP } from "node:net";

const MAX_REQUESTS = 20;
const HOUR_MS = 3_600_000;

const MAX_TRACKED_IPS = 4096;

export function clientIp(header: string | string[] | undefined): string | undefined {
  if (typeof header !== "string") return undefined;
  const ip = header.trim();
  const version = isIP(ip);
  if (version === 4) return ip;
  if (version === 6 && !ip.includes("%")) {
    const normalized = new URL(`http://[${ip}]`).hostname;
    const mapped = /^\[::ffff:([a-f0-9]+):([a-f0-9]+)\]$/.exec(normalized);
    if (mapped?.[1] && mapped[2]) {
      return [mapped[1], mapped[2]].flatMap((part) => {
        const value = Number.parseInt(part, 16);
        return [value >> 8, value & 255];
      }).join(".");
    }
    return normalized;
  }
  return undefined;
}

export function chatLimiter(now = Date.now) {
  const buckets = new Map<string, number[]>();
  return (ip: string): number => {
    const at = now();
    const cutoff = at - HOUR_MS;
    // Buckets are ordered by their most recent accepted request.
    for (const [key, times] of buckets) {
      if ((times.at(-1) ?? 0) > cutoff) break;
      buckets.delete(key);
    }
    const times = (buckets.get(ip) ?? []).filter((time) => time > cutoff);
    const oldest = times[0];
    if (oldest !== undefined && times.length >= MAX_REQUESTS) return Math.ceil((oldest - cutoff) / 1000);
    if (!buckets.has(ip) && buckets.size >= MAX_TRACKED_IPS) return 60;
    buckets.delete(ip);
    buckets.set(ip, [...times, at]);
    return 0;
  };
}

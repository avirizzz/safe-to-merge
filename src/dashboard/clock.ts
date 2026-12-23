// IST has no daylight saving, so a fixed offset works.
const OFFSET_MS = 5.5 * 3_600_000;

function shifted(when: string | number): string | undefined {
  const ms = typeof when === "number" ? when : Date.parse(when);
  return Number.isFinite(ms) ? new Date(ms + OFFSET_MS).toISOString() : undefined;
}

export const istClock = (when: string | number): string => shifted(when)?.slice(11, 19) ?? "--:--:--";
export const istTime = (when: string | number): string => `${istClock(when)} IST`;
export const istDay = (when: number): string => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" }).format(when);

export function istMinute(when: string | number): string {
  const s = shifted(when);
  return s === undefined ? "Not recorded" : `${s.slice(0, 10)} ${s.slice(11, 16)} IST`;
}

export function istDateTime(when: string | number): string {
  const s = shifted(when);
  return s === undefined ? "Not recorded" : `${s.slice(0, 10)} ${s.slice(11, 19)} IST`;
}

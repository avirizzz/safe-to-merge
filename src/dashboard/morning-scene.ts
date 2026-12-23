import { esc } from "../report/report.ts";
import { istClock, istDay } from "./clock.ts";
import { displayText } from "./display.ts";
import type { snapshot } from "./recording.ts";

type View = ReturnType<typeof snapshot>;
const point = (centre: number, unit: number, radius: number) => (centre + unit * radius).toFixed(1);
const rays = Array.from({ length: 12 }, (_, i) => {
  const x = Math.cos((i * Math.PI) / 6);
  const y = Math.sin((i * Math.PI) / 6);
  return `<line x1="${point(150, x, 64)}" y1="${point(110, y, 64)}" x2="${point(150, x, 86)}" y2="${point(110, y, 86)}"/>`;
}).join("");

const SKY = `<svg class="sunrise" viewBox="0 0 300 210" aria-hidden="true" focusable="false">
<g class="sun"><g stroke="#fff3b0" stroke-width="7" stroke-linecap="round">${rays}</g><circle cx="150" cy="110" r="50" fill="#ffd93d" stroke="#141935" stroke-width="4"/><circle cx="150" cy="110" r="32" fill="#ffe97a"/></g>
<g fill="#fff"><path d="M34 172c0-15 12-23 25-20 5-14 29-15 35 0 14-3 24 7 20 20z"/><path d="M214 58c0-10 8-16 17-13 3-10 20-10 23 0 9-2 16 5 14 13z" opacity=".85"/></g>
<g fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"><path d="M36 52q8-9 16 0q8-9 16 0"/><path d="M76 28q5-6 11 0q5-6 11 0"/></g></svg>`;

const HILLS = `<svg class="hills" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
<path d="M0 64C140 18 290 28 430 60S720 94 850 50 960 36 1000 46V100H0Z" fill="#3d2b73" opacity=".7"/><path d="M0 86C180 56 330 96 520 80S820 52 1000 82V100H0Z" fill="#141935"/></svg>`;

export const CUP = `<svg class="cup" viewBox="0 0 32 32" width="30" height="30" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 13h17v8a7 7 0 0 1-7 7h-3a7 7 0 0 1-7-7z" fill="#ffd93d"/><path d="M23 15h2a4 4 0 0 1 0 8h-2M11 4c-2 2 2 4 0 6M17 4c-2 2 2 4 0 6"/></svg>`;

export function hero(v: View, headline: string): string {
  const at = v.lastSeen ?? v.start;
  const hours = v.start === null || v.lastSeen === null ? "" : ` The crew worked from ${istClock(v.start).slice(0, 5)} to ${istClock(v.lastSeen).slice(0, 5)} IST.`;
  return `<header class="dawn"><div class="dawn-text"><h1>Good morning.</h1>${at === null ? "" : `<p class="dawn-day">${esc(istDay(at))}.${hours}</p>`}
    <p class="verdict">${esc(headline)}</p><p class="run-id"><code>${esc(displayText(v.run))}</code> <span class="tag">Recording</span></p></div>${SKY}${HILLS}</header>`;
}

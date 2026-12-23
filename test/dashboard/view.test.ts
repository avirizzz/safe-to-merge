import assert from "node:assert/strict";
import { test } from "node:test";
import { snapshot } from "../../src/dashboard/recording.ts";
import { dashboardHtml } from "../../src/dashboard/view.ts";
import { readEvents } from "../../src/workflow/event-log.ts";

const run = "2026-12-23-trial2";
const brief = { page: "brief", live: false, brief: true } as const;

test("renders the saved refund run with local drill and pinned commit evidence", () => {
  const view = snapshot(run, readEvents(`runs/${run}/events.jsonl`), "", "", undefined, true);
  const html = dashboardHtml(view, "off", brief);
  assert.match(html, /<h1>Morning brief<\/h1>/);
  assert.match(html, /1 fix merged\. 1 finding still open\./);
  assert.match(html, /<span class="tag">Recording<\/span>/);
  assert.match(html, /68 tests, 0 failing/);
  assert.match(html, /Lost response saved the wrong refund ID/);
  assert.match(html, /Payment call exceeded 5 s/);
  assert.match(html, /Good morning\. Here’s what the crew got done\./);
  assert.match(html, /href="\/technical-report\.pdf" download/);
  assert.match(html, /<summary>Technical logs<\/summary>/);
  assert.match(html, /the server issued rfnd_test_000001/);
  assert.doesNotMatch(html, /fake|planted/i);
  assert.ok(html.indexOf("Morning brief</h1>") < html.indexOf("Run log</h2>"));
  assert.match(html, /\/evidence\/drills\/after-refund-error\.json/);
  assert.match(html, /\/commit\/fd4e5d4/);
  assert.match(html, /No passing rerun was recorded/);
  assert.match(html, /<th scope="col">Agent \/ job<\/th>/);
  assert.ok(html.indexOf('id="event-9"') < html.indexOf('id="event-37"'));
  assert.match(html, /No Guard samples were saved/);
  assert.match(html, /src="\/live\.js"/);
});

test("live renders an empty state, polls, and escapes log text before displaying it", () => {
  const empty = snapshot(run, [], "", "");
  assert.match(dashboardHtml(empty), /Waiting for shift activity/);
  assert.match(dashboardHtml(empty), /src="\/live\.js"/);
  const events = [{ id: 1, at: "2026-12-23T16:00:00.000Z", agent: "arsonist", job: "test", state: "failed" as const, message: "<b>fake event: pre-planned bug, planted issue, seeded finding</b>", evidence: [] }];
  const html = dashboardHtml(snapshot(run, events, "", ""));
  assert.match(html, /&lt;b&gt;test event: bug, issue, finding&lt;\/b&gt;/);
  assert.match(html, /Unproven/);
  assert.doesNotMatch(html, /<b>test event|fake event|pre-planned|planted|seeded/);
});

test("the shift console leads with timers, crew, activity and logged diffs", () => {
  const events = readEvents(`runs/${run}/events.jsonl`).slice(0, 21);
  const shift = [
    `2026-12-23T08:00:00.000Z started run ${run}: 6 hours, deadline 2026-12-23T14:00:00.000Z, budget $2, spent so far $0.000000`,
    "2026-12-23T08:16:38.000Z job refund (fix) starts, attempt 1",
    "2026-12-23T08:17:19.000Z heartbeat: 0 of 11 jobs finished",
  ].join("\n");
  const now = Date.parse("2026-12-23T08:18:00.000Z");
  const html = dashboardHtml(snapshot(run, events, shift, "", now), "enabled");
  assert.match(html, /<h1>Live run<\/h1>/);
  assert.match(html, /Available when the run finishes/);
  assert.doesNotMatch(html, /href="\/brief"|technical-report\.pdf|Good morning/);
  assert.match(html, /data-until="\d+">05:42:00/);
  assert.match(html, /<h3>Fire Marshal<\/h3><span class="tag fixed">Active/);
  assert.match(html, /<h3>Guard<\/h3>/);
  assert.match(html, /0 \/ 11 jobs finished/);
  assert.match(html, /\/pull\/1\/files"[^>]*>fix pull request \(PR diff\)/);
  assert.match(html, /\/blob\/fd4e5d4[0-9a-f]+\/src\/services\/payments\/razorpay\.js/);
  assert.match(html, /id="log-shift\.log"/);
  const done = dashboardHtml(snapshot(run, events, `${shift}\n2026-12-23T08:19:00.000Z shift ends: every job is finished`, "", now + 90_000));
  assert.match(done, /Run finished/);
  assert.match(done, /href="\/brief"/);
  assert.match(done, /<h1>No run is live<\/h1>/);
  assert.doesNotMatch(done, /Good morning/);
  assert.doesNotMatch(done, /data-(?:until|since)=/);
});

test("chat is reachable from the masthead and stays outside live refresh panels", () => {
  const view = snapshot(run, [], "", "");
  const html = dashboardHtml(view, "enabled");
  assert.match(html, /<header class="mast">.*aria-controls="chat"/);
  assert.match(html, /<aside id="chat" class="chat" aria-labelledby="chat-title" hidden>/);
  assert.match(html, /aria-label="Conversation" role="log"/);
  assert.match(dashboardHtml(view, "not configured"), /src="\/chat\.js"/);
  assert.doesNotMatch(dashboardHtml(view), /id="chat-toggle"/);
});

test("a trial that stopped in Medic does not claim a merge or a passing test suite", () => {
  const first = "2026-12-23-trial1";
  const events = readEvents(`runs/${first}/events.jsonl`);
  const incomplete = dashboardHtml(snapshot(first, events, "", ""));
  assert.match(incomplete, /no completion record/);
  assert.doesNotMatch(incomplete, /Good morning|technical-report\.pdf/);
  const html = dashboardHtml(snapshot(first, events, "", "", undefined, true), "off", brief);
  assert.match(html, /3 findings still open\. No fix merged\./);
  assert.match(html, /No test total recorded for a merged fix/);
  assert.doesNotMatch(html, /checked commit<\/a>/);
});

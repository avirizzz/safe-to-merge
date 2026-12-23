import assert from "node:assert/strict";
import { test } from "node:test";
import { snapshot } from "../../src/dashboard/recording.ts";
import { dashboardHtml } from "../../src/dashboard/view.ts";
import { readEvents } from "../../src/workflow/event-log.ts";

const run = "2026-12-23-trial2";

test("renders the saved refund run with local drill and pinned commit evidence", () => {
  const view = snapshot(run, "recording", readEvents(`runs/${run}/events.jsonl`), "", "");
  const html = dashboardHtml(view);
  assert.match(html, /<h1>Morning brief<\/h1>/);
  assert.match(html, /1 fix merged\. 1 finding still open\./);
  assert.match(html, /<span class="tag">Recording<\/span>/);
  assert.match(html, /68 tests, 0 failing/);
  assert.match(html, /Lost response saved the wrong refund ID/);
  assert.match(html, /Payment call exceeded 5 s/);
  assert.match(html, /<summary>look at the more boring ahh stuff<\/summary>/);
  assert.match(html, /the server issued rfnd_test_000001/);
  assert.doesNotMatch(html, /fake|planted/i);
  assert.ok(html.indexOf("Morning brief</h1>") < html.indexOf("Run log</h2>"));
  assert.match(html, /\/evidence\/drills\/after-refund-error\.json/);
  assert.match(html, /\/commit\/fd4e5d4/);
  assert.match(html, /No passing rerun was recorded/);
  assert.match(html, /<th scope="col">Agent \/ job<\/th>/);
  assert.ok(html.indexOf('id="event-9"') < html.indexOf('id="event-37"'));
  assert.match(html, /No Guard samples were saved/);
  assert.doesNotMatch(html, /<script/);
});

test("live renders an empty state, polls, and escapes log text before displaying it", () => {
  const empty = snapshot(run, "live", [], "", "");
  assert.match(dashboardHtml(empty), /Waiting for shift activity/);
  assert.match(dashboardHtml(empty), /src="\/live\.js"/);
  const events = [{ id: 1, at: "2026-12-23T16:00:00.000Z", agent: "arsonist", job: "test", state: "failed" as const, message: "<b>fake event</b>", evidence: [] }];
  const html = dashboardHtml(snapshot(run, "live", events, "", ""));
  assert.match(html, /&lt;b&gt;test event&lt;\/b&gt;/);
  assert.match(html, /Unproven/);
  assert.doesNotMatch(html, /<b>test event<\/b>|fake event/);
});

test("chat is reachable from the masthead and stays outside live refresh panels", () => {
  const view = snapshot(run, "live", [], "", "");
  const html = dashboardHtml(view, "enabled");
  assert.match(html, /<header class="mast">.*aria-controls="chat"/);
  assert.match(html, /<aside id="chat" class="chat" aria-labelledby="chat-title" hidden>/);
  assert.match(html, /aria-label="Conversation" role="log"/);
  assert.match(dashboardHtml(view, "not configured"), /src="\/chat\.js"/);
  assert.doesNotMatch(dashboardHtml(view), /id="chat-toggle"/);
});

test("a trial that stopped in Medic does not claim a merge or a passing test suite", () => {
  const first = "2026-12-23-trial1";
  const view = snapshot(first, "recording", readEvents(`runs/${first}/events.jsonl`), "", "");
  const html = dashboardHtml(view);
  assert.match(html, /3 findings still open\. No fix merged\./);
  assert.match(html, /No test total recorded for a merged fix/);
  assert.doesNotMatch(html, /checked commit<\/a>/);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { snapshot } from "../../src/dashboard/recording.ts";
import { dashboardHtml } from "../../src/dashboard/view.ts";
import { readEvents } from "../../src/workflow/event-log.ts";

const run = "2026-12-23-trial2";

test("renders the saved refund run with local drill and pinned commit evidence", () => {
  const view = snapshot(run, "recording", readEvents(`runs/${run}/events.jsonl`), "", "");
  const html = dashboardHtml(view);
  assert.match(html, /Night shift recording/);
  assert.match(html, /\/evidence\/drills\/after-refund-error\.json/);
  assert.match(html, /\/commit\/fd4e5d4/);
  assert.match(html, /No passing rerun recorded/);
  assert.match(html, /No Guard samples were saved/);
  assert.doesNotMatch(html, /<script/);
});

test("live renders an empty state, polls, and escapes log text before displaying it", () => {
  const empty = snapshot(run, "live", [], "", "");
  assert.match(dashboardHtml(empty), /Waiting for shift activity/);
  assert.match(dashboardHtml(empty), /src="\/live\.js"/);
  const events = [{ id: 1, at: "2026-12-23T16:00:00.000Z", agent: "arsonist", job: "test", state: "failed" as const, message: "<b>fake event</b>", evidence: [] }];
  const html = dashboardHtml(snapshot(run, "live", events, "", ""));
  assert.match(html, /&lt;b&gt;fake event&lt;\/b&gt;/);
  assert.match(html, /unproven/);
  assert.doesNotMatch(html, /<b>fake event<\/b>/);
});

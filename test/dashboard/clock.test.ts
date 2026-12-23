import assert from "node:assert/strict";
import { test } from "node:test";
import { istClock, istDateTime, istMinute, istTime } from "../../src/dashboard/clock.ts";

test("times are shown in India Standard Time, including across midnight", () => {
  assert.equal(istTime("2026-12-23T11:35:18.269Z"), "17:05:18 IST");
  assert.equal(istClock("2026-12-23T11:35:18.269Z"), "17:05:18");
  assert.equal(istDateTime("2026-12-23T19:00:00.000Z"), "2026-12-24 00:30:00 IST");
  assert.equal(istMinute(Date.parse("2026-12-23T17:35:18.269Z")), "2026-12-23 23:05 IST");
  assert.equal(istTime("not a time"), "--:--:-- IST");
  assert.equal(istMinute(Number.NaN), "Not recorded");
});

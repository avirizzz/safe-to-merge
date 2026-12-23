import assert from "node:assert/strict";
import { test } from "node:test";
import { assertNoRealRazorpayKeys, findRealRazorpayKeys } from "../../src/drills/safety.ts";

// Built in pieces so this file never looks like a real key to the secret scan.
const liveLooking = "rzp_" + "live_" + "x".repeat(12);
const testLooking = "rzp_" + "test_" + "x".repeat(12);

test("accepts an empty environment and the fake key", () => {
  assert.deepEqual(findRealRazorpayKeys({}), []);
  assert.doesNotThrow(() => assertNoRealRazorpayKeys({ RAZORPAY_KEY_ID: "fake_key_id" }));
});

test("refuses live and test keys and names the variable, not the value", () => {
  assert.deepEqual(findRealRazorpayKeys({ RAZORPAY_KEY_ID: liveLooking, RAZORPAY_KEY_SECRET: testLooking }), [
    "RAZORPAY_KEY_ID",
    "RAZORPAY_KEY_SECRET",
  ]);
  assert.throws(
    () => assertNoRealRazorpayKeys({ RAZORPAY_KEY_ID: liveLooking }),
    (error: Error) => error.message.includes("RAZORPAY_KEY_ID") && !error.message.includes(liveLooking),
  );
});

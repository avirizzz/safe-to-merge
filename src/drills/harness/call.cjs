// Runs one exported payment function of the target and prints its outcome on one line.
const path = require("node:path");

function emit(outcome) {
  process.stdout.write(`RESULT:${JSON.stringify(outcome)}\n`, () => process.exit(0));
}

const target = require(path.join(process.env.TARGET_DIR, "src/services/payments/razorpay.js"));
const fn = target[process.env.CALL_NAME];
if (typeof fn !== "function") {
  emit({ ok: false, error: `the target has no function ${process.env.CALL_NAME}` });
} else {
  Promise.resolve()
    .then(() => fn(...JSON.parse(process.env.CALL_ARGS ?? "[]")))
    .then(
      (result) => emit({ ok: true, result }),
      (error) => emit({ ok: false, error: String(error && error.message ? error.message : JSON.stringify(error)) }),
    );
}

// The crew must never reach real Razorpay. Any real-looking key in the environment stops it.
const REAL_KEY = /^rzp_(live|test)_/;
const KEY_NAMES = ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_API_KEY"];

export function findRealRazorpayKeys(env: Record<string, string | undefined>): string[] {
  return KEY_NAMES.filter((name) => REAL_KEY.test(env[name] ?? ""));
}

// Names only, never values, so nothing secret reaches a log.
export function assertNoRealRazorpayKeys(env: Record<string, string | undefined>): void {
  const found = findRealRazorpayKeys(env);
  if (found.length > 0) {
    throw new Error(`Refusing to start: a real Razorpay key is set in ${found.join(", ")}`);
  }
}

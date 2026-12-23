// Preloaded into the child that runs one target call. It points the Razorpay SDK at the fake
// server and refuses every other connection, so the target itself never needs editing.
const path = require("node:path");
const net = require("node:net");

const fakeUrl = process.env.FAKE_RAZORPAY_URL;
const targetDir = process.env.TARGET_DIR;
if (!fakeUrl || !targetDir) throw new Error("harness needs FAKE_RAZORPAY_URL and TARGET_DIR");

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

function hostOf(args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (first && typeof first === "object") return first.path ? "unix-socket" : (first.host ?? "localhost");
  if (typeof first === "number") return typeof args[1] === "string" ? args[1] : "localhost";
  return "unix-socket";
}

const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function connect(...args) {
  const host = hostOf(args);
  if (!LOCAL_HOSTS.has(host)) throw new Error(`blocked: the drill may only connect to the fake server, not ${host}`);
  return realConnect.apply(this, args);
};

// The SDK hard-codes https://api.razorpay.com when it builds its axios client.
const sdkEntry = require.resolve("razorpay", { paths: [targetDir] });
const axios = require(require.resolve("axios", { paths: [path.dirname(sdkEntry)] }));
const create = axios.create.bind(axios);
axios.create = (config) => create({ ...config, baseURL: fakeUrl });

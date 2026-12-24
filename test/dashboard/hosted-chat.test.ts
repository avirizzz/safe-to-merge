import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { chatLimiter } from "../../src/dashboard/chat-limit.ts";
import { hostedChat } from "../../src/dashboard/hosted-chat.ts";
import { snapshot } from "../../src/dashboard/recording.ts";

const runs = ["2026-12-23-trial3", "2026-12-23-shift1"] as const;
test("each IP regains slots as individual requests leave the rolling hour", () => {
  let now = 10_000;
  const limit = chatLimiter(() => now);
  assert.equal(limit("192.0.2.1"), 0);
  now += 1000;
  for (let i = 1; i < 20; i++) assert.equal(limit("192.0.2.1"), 0);
  assert.equal(limit("192.0.2.1"), 3599);
  assert.equal(limit("192.0.2.2"), 0);
  now += 3_599_000;
  assert.equal(limit("192.0.2.1"), 0);
  assert.equal(limit("192.0.2.1"), 1);
  now += 1000;
  assert.equal(limit("192.0.2.1"), 0);
});

test("hosted chat shares a 20-request quota across the two runs without a login", async (t) => {
  let calls = 0;
  const runView = (run: string) => snapshot(run, [{ id: 1, at: "2026-12-23T19:00:00.000Z", job: "verification", agent: "shift", state: "done", message: "Saved result", evidence: [] }], "", "");
  const handler = hostedChat(runView, { GROQ_API_KEY: "unit-key" }, async (url, request) => {
    assert.equal(url, "https://api.groq.com/openai/v1/chat/completions");
    const payload = JSON.parse(String(request?.body)) as { model: string; response_format: object };
    assert.equal(payload.model, "openai/gpt-oss-120b");
    assert.deepEqual(payload.response_format, { type: "json_object" });
    const call = calls++;
    if (call === 20) return new Response("private provider error details", { status: 401 });
    assert.ok(String(request?.body).includes(runs[call % 2] ?? "not-a-run"));
    return Response.json({ choices: [{ message: { content: '{"answer":"Saved result.","eventIds":[1]}' } }] });
  });
  const server = createServer((req, res) => void handler(req, res));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `https://127.0.0.1:${address.port}`;
  const send = (run: string, ip = "192.0.2.1", source = origin) => fetch(`http://127.0.0.1:${address.port}/ask?run=${run}`, {
    method: "POST", headers: { Origin: source, "Content-Type": "application/json", "X-Vercel-Forwarded-For": ip }, body: '{"question":"What happened?"}',
  });
  assert.equal((await send(runs[0] ?? "", "192.0.2.1", "https://elsewhere.example")).status, 403);
  assert.equal((await send("2026-12-23-trial2")).status, 404);
  assert.equal((await send(runs[0] ?? "", "192.0.2.1, 192.0.2.2")).status, 503);
  assert.equal(calls, 0);
  for (let i = 0; i < 20; i++) {
    const response = await send(runs[i % 2] ?? "");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { text: "Saved result.", citations: [1] });
  }
  const limited = await send(runs[1] ?? "", "::ffff:c000:201");
  assert.equal(limited.status, 429);
  const retryAfter = Number(limited.headers.get("retry-after"));
  assert.ok(retryAfter > 0 && retryAfter <= 3600);
  assert.equal(calls, 20);
  const denied = await send(runs[0] ?? "", "192.0.2.2");
  assert.equal(denied.status, 502);
  assert.deepEqual(await denied.json(), { error: "The chat provider could not answer. You can still open the run log.", providerStatus: 401 });
  assert.equal(calls, 21);
});

import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { createOpenRouterChat, parseAsk } from "../../src/dashboard/chat.ts";
import { snapshot } from "../../src/dashboard/recording.ts";
import { createDashboard, HOST } from "../../src/dashboard/server.ts";
import { readEvents } from "../../src/workflow/event-log.ts";

const run = "2026-12-23-trial2";

test("sends selected events and follow-up context; only cites supplied IDs", async () => {
  const events = readEvents(`runs/${run}/events.jsonl`);
  const view = snapshot(run, "recording", events, "", "");
  const answer = createOpenRouterChat("fake-unit-key", "example/model", async (url, request) => {
    assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
    const body = String(request?.body);
    assert.match(body, /What did it fix\?/);
    assert.match(body, /Why did it stay open\?/);
    assert.match(body, /Payment call exceeded five seconds/);
    assert.match(body, /68 tests, 0 failing/);
    assert.doesNotMatch(body, /github\.com|sonarcloud\.io|fake-unit-key/);
    assert.match(body, /"type":"json_object"/);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ answer: "The call timed out [event 11]. [event 9999]", eventIds: [11, 37, 9999, "36"] }) } }] });
  });
  const ask = parseAsk({ question: "Why did it stay open?", history: [{ role: "user", content: "What did it fix?" }] });
  assert.ok(ask);
  assert.deepEqual(await answer(view, ask), { text: "The call timed out [event 11].", citations: [11, 37] });
});

test("refuses malformed chat input and does not call the model for an empty run", async () => {
  assert.equal(parseAsk({ question: "x".repeat(501) }), undefined);
  assert.equal(parseAsk({ question: "   " }), undefined);
  assert.equal(parseAsk({ question: "ok", history: [{ role: "system", content: "bad role" }] }), undefined);
  const chat = createOpenRouterChat("fake-unit-key", "example/model", () => { throw new Error("Unexpected network call"); });
  const answer = await chat(snapshot(run, "live", [], "", ""), { question: "What happened?", history: [] });
  assert.match(answer.text, /No events/);
});

test("only same-origin JSON requests reach the model, and provider errors do not leak", async (t) => {
  let calls = 0;
  const server = createDashboard({ run, mode: "recording", runsDir: "runs", render: () => "brief", chat: (view, ask) => {
    calls++;
    assert.equal(view.counts.fixes, 1);
    if (ask.question === "fail") throw new Error("sensitive provider output");
    return Promise.resolve({ text: "fixed", citations: [37] });
  } });
  server.listen(0, HOST);
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://${HOST}:${address.port}`;
  const send = (source: string, body: string) => fetch(`${origin}/ask`, { method: "POST", headers: { Origin: source, "Content-Type": "application/json" }, body });
  assert.equal((await send("https://elsewhere.example", '{"question":"ask"}')).status, 403);
  assert.equal((await send(origin, "{")).status, 400);
  assert.equal((await send(origin, JSON.stringify({ question: "x".repeat(9000) }))).status, 400);
  assert.equal(calls, 0);
  assert.deepEqual(await (await send(origin, '{"question":"ask"}')).json(), { text: "fixed", citations: [37] });
  const failure = await send(origin, '{"question":"fail"}');
  assert.equal(failure.status, 502);
  assert.doesNotMatch(await failure.text(), /sensitive provider output/);
});

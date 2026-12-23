import type { IncomingMessage } from "node:http";
import { parseAsk } from "./chat.ts";
import type { RunChat } from "./chat.ts";

const MAX_BODY = 8192;

async function readQuestion(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.byteLength;
    if (size > MAX_BODY) {
      req.resume();
      return undefined;
    }
    chunks.push(chunk);
  }
  return parseAsk(JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown);
}

export function chatRoute(chat: RunChat, readView: (url: string) => Parameters<RunChat>[0]) {
  let busy = false;
  return async (req: IncomingMessage, origin: string) => {
    if (req.headers.origin !== origin || req.headers["content-type"] !== "application/json") return { status: 403, body: { error: "Use the chat on the local dashboard." } };
    if (busy) return { status: 429, body: { error: "Wait for the current answer first." } };
    busy = true;
    try {
      const ask = await readQuestion(req).catch(() => undefined);
      if (ask === undefined) return { status: 400, body: { error: "Use a question of 1–500 characters and a short conversation." } };
      return { status: 200, body: await chat(readView(req.url ?? ""), ask) };
    } catch {
      return { status: 502, body: { error: "OpenRouter could not answer. Check your key, model, or connection. You can still open the run log." } };
    } finally {
      busy = false;
    }
  };
}

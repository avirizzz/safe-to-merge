import type { IncomingMessage } from "node:http";
import { ChatProviderError, parseAsk } from "./chat.ts";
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

export function chatRoute(chat: RunChat, readView: (url: string) => Parameters<RunChat>[0], reportProviderStatus = false) {
  let busy = false;
  return async (req: IncomingMessage, origin: string) => {
    if (req.headers.origin !== origin || req.headers["content-type"] !== "application/json") return { status: 403, body: { error: "Use chat from the dashboard." } };
    if (busy) return { status: 429, body: { error: "Wait for the current answer first." } };
    busy = true;
    try {
      const ask = await readQuestion(req).catch(() => undefined);
      if (ask === undefined) return { status: 400, body: { error: "Use a question of 1–500 characters and a short conversation." } };
      let view;
      try {
        view = readView(req.url ?? "");
      } catch (error) {
        if (!reportProviderStatus) throw error;
        return { status: 502, body: { error: "Chat could not load the saved run. You can still open the run log." } };
      }
      return { status: 200, body: await chat(view, ask) };
    } catch (error) {
      const diagnostic = reportProviderStatus && error instanceof ChatProviderError ? { providerStatus: error.status } : {};
      return { status: 502, body: { error: "The chat provider could not answer. You can still open the run log.", ...diagnostic } };
    } finally {
      busy = false;
    }
  };
}

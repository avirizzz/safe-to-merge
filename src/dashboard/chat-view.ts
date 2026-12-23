export type ChatStatus = "enabled" | "not configured" | "off";

export function chatToggle(status: ChatStatus): string {
  return status === "off" ? "" : `<button id="chat-toggle" type="button" aria-controls="chat" aria-expanded="false">Run chat</button>`;
}

export function chatPanel(status: ChatStatus): string {
  if (status === "off") return "";
  const content = status === "not configured" ? `<p class="chat-empty">Set <code>OPENROUTER_API_KEY</code> and a model, then restart the dashboard with <code>--chat</code>.</p>` : `
    <div id="chat-thread" class="chat-thread">
      <p class="chat-empty" id="chat-empty">Ask what changed, which check passed, or where an agent is working. Follow log links to verify the answer.</p>
      <ol id="chat-history" aria-label="Conversation" role="log"></ol>
    </div>
    <form id="chat-form" aria-describedby="chat-note">
      <div class="chat-tools"><button id="chat-summary" class="secondary" type="button">Summarize this run</button><p id="chat-status" role="status"></p></div>
      <label for="chat-question">Message</label><div class="chat-compose">
      <input id="chat-question" maxlength="500" required autocomplete="off" placeholder="What happened in this run?"><button type="submit">Send</button></div>
      <p id="chat-note">Messages and selected log entries go to OpenRouter. Requests may cost money. Chat cannot control the run.</p>
    </form>`;
  return `<aside id="chat" class="chat" aria-labelledby="chat-title" hidden><header><h2 id="chat-title">Ask about this run</h2><button type="button" id="chat-close">Close</button></header>${content}</aside>`;
}

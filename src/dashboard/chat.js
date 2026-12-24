/* global document, fetch */

const panel = document.getElementById("chat");
const toggle = document.getElementById("chat-toggle");
const close = document.getElementById("chat-close");
const form = document.getElementById("chat-form");
const input = document.getElementById("chat-question");
const summarize = document.getElementById("chat-summary");
const transcript = document.getElementById("chat-history");
const status = document.getElementById("chat-status");
const history = [];
let busy = false;

function setOpen(open) {
  panel.hidden = !open;
  toggle.setAttribute("aria-expanded", String(open));
  if (open) (input ?? close).focus();
  else toggle.focus();
}

toggle.addEventListener("click", () => setOpen(panel.hidden));
close.addEventListener("click", () => setOpen(false));
panel.addEventListener("keydown", (event) => {
  if (event.key === "Escape") setOpen(false);
});

function show(role, text, ids = []) {
  document.getElementById("chat-empty").hidden = true;
  const entry = document.createElement("li");
  entry.className = role === "You" ? "message you" : "message assistant";
  const label = document.createElement("strong");
  label.textContent = role;
  entry.append(label);
  const message = document.createElement("p");
  message.textContent = text;
  entry.append(message);
  if (role === "Run assistant") {
    const refs = document.createElement("div");
    if (ids.length === 0) refs.textContent = "Unverified answer: no matching log entry was cited.";
    for (const id of ids) {
      if (!Number.isSafeInteger(id)) continue;
      const link = document.createElement("a");
      // No log on this page: open the entry on the brief.
      link.href = document.getElementById(`event-${id}`) ? `#event-${id}` : `${document.body.dataset.brief ?? "/brief"}#event-${id}`;
      link.textContent = `Log #${id}`;
      link.addEventListener("click", () => {
        setOpen(false);
        document.getElementById(`event-${id}`)?.focus({ preventScroll: true });
      });
      refs.append(link);
    }
    entry.append(refs);
  }
  transcript.append(entry);
  const thread = document.getElementById("chat-thread");
  thread.scrollTop = thread.scrollHeight;
}

async function ask(question) {
  if (busy || question === "") return;
  busy = true;
  summarize.disabled = true;
  form.querySelector('[type="submit"]').disabled = true;
  status.textContent = "Checking the run evidence…";
  show("You", question);
  try {
    const headers = { "Content-Type": "application/json" };
    const response = await fetch(`/ask?run=${encodeURIComponent(document.body.dataset.run)}`, { method: "POST", headers, body: JSON.stringify({ question, history: history.slice(-4) }) });
    const result = await response.json();
    if (!response.ok) {
      status.textContent = result.error;
      return;
    }
    show("Run assistant", result.text, result.citations);
    history.push({ role: "user", content: question }, { role: "assistant", content: result.text.slice(0, 1600) });
    if (input.value.trim() === question) input.value = "";
    status.textContent = "Answer ready.";
  } catch {
    status.textContent = "Could not reach chat. Try again; the run log is still available.";
  } finally {
    busy = false;
    summarize.disabled = false;
    form.querySelector('[type="submit"]').disabled = false;
  }
}

form?.addEventListener("submit", (event) => { event.preventDefault(); void ask(input.value.trim()); });
summarize?.addEventListener("click", () => void ask("Summarize this run in three short technical bullets with log citations."));

/* global document, fetch */

const form = document.getElementById("chat-form");
const input = document.getElementById("chat-question");
const summarize = document.getElementById("chat-summary");
const transcript = document.getElementById("chat-history");
const status = document.getElementById("chat-status");
const history = [];
let busy = false;

function show(role, text, ids = []) {
  const entry = document.createElement("li");
  const label = document.createElement("strong");
  label.textContent = role;
  entry.append(label);
  const message = document.createElement("p");
  message.textContent = text;
  entry.append(message);
  if (role === "OpenRouter") {
    const refs = document.createElement("div");
    if (ids.length === 0) refs.textContent = "Unverified answer: no matching log entry was cited.";
    for (const id of ids) {
      if (!Number.isSafeInteger(id)) continue;
      const link = document.createElement("a");
      link.href = `#event-${id}`;
      link.textContent = `Log #${id}`;
      refs.append(link);
    }
    entry.append(refs);
  }
  transcript.append(entry);
}

async function ask(question) {
  if (busy || question === "") return;
  busy = true;
  summarize.disabled = true;
  form.querySelector('[type="submit"]').disabled = true;
  status.textContent = "Checking the run evidence…";
  try {
    const response = await fetch("/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question, history: history.slice(-4) }) });
    const result = await response.json();
    if (!response.ok) {
      status.textContent = result.error;
      return;
    }
    show("You", question);
    show("OpenRouter", result.text, result.citations);
    history.push({ role: "user", content: question }, { role: "assistant", content: result.text.slice(0, 1600) });
    if (input.value.trim() === question) input.value = "";
    status.textContent = "Answer ready.";
  } catch {
    status.textContent = "Could not reach chat. The morning brief is still available.";
  } finally {
    busy = false;
    summarize.disabled = false;
    form.querySelector('[type="submit"]').disabled = false;
  }
}

form.addEventListener("submit", (event) => { event.preventDefault(); void ask(input.value.trim()); });
summarize.addEventListener("click", () => void ask("Summarize this run in three short bullets."));

/* global document, DOMParser, fetch, setTimeout */

async function refresh() {
  const error = document.getElementById("refresh-error");
  try {
    const response = await fetch("/", { cache: "no-store" });
    if (!response.ok) throw new Error("Run view unavailable");
    const next = new DOMParser().parseFromString(await response.text(), "text/html");
    for (const panel of document.querySelectorAll("[data-refresh]")) {
      const replacement = next.getElementById(panel.id);
      if (replacement === null || panel.contains(document.activeElement)) continue;
      for (const detail of panel.querySelectorAll("details[open]")) {
        next.getElementById(detail.id)?.setAttribute("open", "");
      }
      if (!panel.isEqualNode(replacement)) panel.replaceWith(replacement);
    }
    if (error.textContent !== "") error.textContent = "";
  } catch {
    error.textContent = "Couldn’t refresh the run. Showing the last loaded view; retrying in two seconds.";
  } finally {
    setTimeout(refresh, 2000);
  }
}

setTimeout(refresh, 2000);

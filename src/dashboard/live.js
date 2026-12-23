/* global document, DOMParser, fetch, location, setTimeout, setInterval */

function tick() {
  const now = Date.now();
  for (const timer of document.querySelectorAll("[data-since], [data-until]")) {
    const since = timer.dataset.since;
    const ms = since === undefined ? Number(timer.dataset.until) - now : now - Number(since);
    const s = Math.max(0, Math.floor(ms / 1000));
    timer.textContent = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, "0")).join(":");
  }
}

async function refresh() {
  const error = document.getElementById("refresh-error");
  try {
    const response = await fetch(location.pathname, { cache: "no-store" });
    if (!response.ok) throw new Error("Run view unavailable");
    const next = new DOMParser().parseFromString(await response.text(), "text/html");
    // Another run took over, or one started or stopped: the page has different panels, so load it afresh.
    const { run, state } = next.body.dataset;
    if (run !== document.body.dataset.run || state !== document.body.dataset.state) return location.reload();
    for (const panel of document.querySelectorAll("[data-refresh]")) {
      const replacement = next.getElementById(panel.id);
      const focused = panel.contains(document.activeElement);
      // The nav must still update after a click on it, or the brief would stay locked.
      if (replacement === null || (focused && panel.id !== "page-nav")) continue;
      for (const detail of panel.querySelectorAll("details[open]")) {
        next.getElementById(detail.id)?.setAttribute("open", "");
      }
      if (!panel.isEqualNode(replacement)) {
        const positions = Array.from(panel.querySelectorAll("[data-keep-scroll]"), (node) => [node.id, node.scrollLeft, node.scrollTop]);
        const link = focused ? document.activeElement.getAttribute("href") : null;
        panel.replaceWith(replacement);
        if (link !== null) replacement.querySelector(`a[href="${link}"]`)?.focus({ preventScroll: true });
        for (const [id, left, top] of positions) document.getElementById(id)?.scrollTo(left, top);
      }
    }
    tick();
    if (error.textContent !== "") error.textContent = "";
  } catch {
    error.textContent = "Couldn’t refresh the run. Showing the last loaded view; retrying in two seconds.";
  } finally {
    setTimeout(refresh, 2000);
  }
}

tick();
setInterval(tick, 1000);
setTimeout(refresh, 2000);

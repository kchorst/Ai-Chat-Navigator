document.getElementById("print").addEventListener("click", () => window.print());
document.getElementById("save").addEventListener("click", () => {
  const copy = document.documentElement.cloneNode(true);
  copy.querySelectorAll("script, button").forEach(element => element.remove());
  const blob = new Blob(["<!doctype html>\n", copy.outerHTML], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "ai-chat-digest.html";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});

async function loadReport() {
  const id = new URL(location.href).searchParams.get("id");
  const key = `report_${id}`;
  const saved = sessionStorage.getItem(key);
  const entries = saved ? JSON.parse(saved) : (await chrome.storage.session.get(key))[key];
  if (!Array.isArray(entries)) {
    document.getElementById("status").textContent = "This report is no longer available. Export it again.";
    return;
  }
  if (!saved) {
    sessionStorage.setItem(key, JSON.stringify(entries));
    await chrome.storage.session.remove(key);
  }
  const main = document.getElementById("entries");
  for (const entry of entries) {
    const article = document.createElement("article");
    const title = document.createElement("h2");
    title.textContent = entry.title;
    const meta = document.createElement("p");
    meta.className = "meta";
    meta.textContent = `${entry.site} · ${entry.date ? new Date(entry.date).toLocaleString() : "Date unavailable"}`;
    const link = document.createElement("a");
    link.textContent = entry.url;
    try {
      const url = new URL(entry.url);
      if (url.protocol === "https:") link.href = url.href;
    } catch { /* Display invalid URLs without a link. */ }
    article.append(title, meta, link);
    if (entry.summary) {
      const summary = document.createElement("p");
      summary.textContent = entry.summary;
      article.append(summary);
    }
    main.append(article);
  }
  document.getElementById("status").textContent = `${entries.length} chats`;
}

loadReport().catch(error => {
  document.getElementById("status").textContent = `Unable to load report: ${error.message}`;
});

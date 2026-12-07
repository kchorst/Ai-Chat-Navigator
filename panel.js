// panel.js — v14 (Chat Distiller: Tier 1 Quick Distill + Tier 2 Deep Dive)

const SITES = {
  claude:     { name:"Claude",     color:"#d4956a", url:"https://claude.ai",               hosts:["claude.ai"] },
  gemini:     { name:"Gemini",     color:"#5b9cf6", url:"https://gemini.google.com",       hosts:["gemini.google.com"] },
  perplexity: { name:"Perplexity", color:"#20b8cd", url:"https://www.perplexity.ai",       hosts:["www.perplexity.ai"] },
  chatgpt:    { name:"ChatGPT", color:"#a99dfb", url:"https://chatgpt.com", hosts:["chatgpt.com"] },
  copilot:    { name:"Copilot", color:"#a99dfb", url:"https://copilot.com", hosts:["copilot.com","copilot.microsoft.com"] }
};

function tabMatchesSite(tab, info) {
  try { return info.hosts.includes(new URL(tab.url).hostname); }
  catch { return false; }
}


let cache      = {};
let openTabs   = {};
let filterSite = "all";
let focusedSiteRequest = 0;
let sortCol    = "age";
let sortDir    = -1;
let searchQ    = "";

// Appended to every injected prompt so the user knows the final action.
const SEND_INSTRUCTION = "\n\n(When ready, press Enter / click Send to run this.)";

// Distiller state
let distillTabId  = null;
let distillSite   = null;
let distillState  = "idle";

// Selected chat (for distiller targeting)
let selectedChat  = null;  // { site, url, title } | null
const selectedKeys = new Set();
let visibleRows = [];
let selectionAnchor = null;
let batchRunning = false;
let stopRequested = false;
let pendingDelete = null;
const chatKey = chat => `${chat.site}\n${chat.url}`;

// ─────────────────────────────────────────────────────────────────────────────
// INIT
// ─────────────────────────────────────────────────────────────────────────────

async function init() {
  await refreshOpenTabs();

  const keys = Object.keys(SITES).map(k => `chats_${k}`);
  chrome.storage.local.get(keys, data => {
    for (const k of Object.keys(SITES)) {
      if (data[`chats_${k}`]) cache[k] = data[`chats_${k}`];
    }
    render();
    updatePills();
    updateFooter();
    updateDistillUI();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    let changed = false;
    for (const k of Object.keys(SITES)) {
      if (changes[`chats_${k}`]?.newValue) {
        cache[k] = changes[`chats_${k}`].newValue;
        changed = true;
      }
    }
    if (changed) {
      render();
      updateSelection();
      updatePills();
      updateFooter();
    }

    // Distill injection result feedback
    if (changes.distill_inject_result?.newValue) {
      const r = changes.distill_inject_result.newValue;
      if (r.ok) {
        distillState = "injected";
        updateDistillUI();
        setDistillStatus("✓ Prompt ready — press Enter or click Send in the new tab.", "ok");
      } else {
        distillState = "failed";
        updateDistillUI();
        // Clipboard fallback: if injection failed and we have the prompt, copy it
        if (r.prompt) {
          navigator.clipboard.writeText(r.prompt).then(() => {
            setDistillStatus("Injection failed — prompt copied to clipboard. Paste it manually.", "warn");
          }).catch(() => {
            setDistillStatus(`Injection failed (${r.reason || "unknown"}). Open the tab and paste manually.`, "warn");
          });
        } else {
          setDistillStatus(`Could not inject prompt (${r.reason || "unknown"}).`, "warn");
        }
      }
      // Clean up the result key
      chrome.storage.local.remove(["distill_inject_result"]);
    }
  });

  chrome.tabs.onActivated.addListener(() => syncFocusedSite());
  chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
    if (change.url && tab.active) syncFocusedSite();
  });
  chrome.windows.onFocusChanged.addListener(windowId => {
    if (windowId !== chrome.windows.WINDOW_ID_NONE) syncFocusedSite();
  });
  syncFocusedSite();
  setInterval(refreshOpenTabs, 4000);
  refreshHistories(true);
}

function setSiteFilter(site) {
  if (site === filterSite) return;
  filterSite = site;
  if (site !== "all" && selectedChat && selectedChat.site !== site) selectedChat = null;
  updatePills();
  render();
  updateDistillUI();
}

async function syncFocusedSite() {
  const request = ++focusedSiteRequest;
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (request !== focusedSiteRequest || !tabs[0]) return;
    const match = Object.entries(SITES).find(([, info]) => tabMatchesSite(tabs[0], info));
    if (match) setSiteFilter(match[0]);
  } catch (error) {
    console.warn("Could not detect the active AI tab:", error.message);
  }
}

async function refreshOpenTabs() {
  const tabs = await chrome.tabs.query({});
  openTabs = {};
  tabs.forEach(tab => {
    for (const [k, info] of Object.entries(SITES)) {
      if (tabMatchesSite(tab, info)) openTabs[k] = tab.id;
    }
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// PILLS
// ─────────────────────────────────────────────────────────────────────────────

function updatePills() {
  document.querySelectorAll(".pill[data-site]").forEach(pill => {
    const site = pill.dataset.site;

    if (site === "all") {
      const total = Object.values(cache).reduce((s,e) => s+(e.chats?.length||0), 0);
      pill.classList.toggle("cached", total > 0);
      pill.classList.toggle("active", filterSite === "all");
      pill.setAttribute("aria-pressed", String(filterSite === "all"));
      return;
    }

    const count = cache[site]?.chats?.length || 0;
    pill.classList.toggle("cached", count > 0);
    pill.classList.toggle("active", filterSite === site);
    pill.setAttribute("aria-pressed", String(filterSite === site));
    const name = SITES[site].name + (site === "copilot" ? " (experimental)" : "");
    pill.setAttribute("aria-label", `${name}${count ? `, ${count} chats` : ""}`);
    pill.title = `${name}${count ? ` — ${count} chats` : ""}`;

    let bubble = pill.querySelector(".pill-count");
    if (count > 0) {
      if (!bubble) {
        bubble = document.createElement("span");
        bubble.className = "pill-count";
        pill.appendChild(bubble);
      }
      bubble.textContent = count;
    } else {
      bubble?.remove();
    }
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// RENDER
// ─────────────────────────────────────────────────────────────────────────────

function render() {
  const wrap = document.getElementById("table-wrap");
  const q = searchQ.toLowerCase().trim();

  let rows = [];

  for (const [site, entry] of Object.entries(cache)) {
    (entry.chats || []).forEach(chat =>
      rows.push({
        site,
        title: chat.title,
        url: chat.url,
        pinned: chat.pinned,
        occurredAt: chat.occurredAt || null,
        scrapedAt: entry.scrapedAt || null
      })
    );
  }

  const totalAll = rows.length;

  if (filterSite !== "all") rows = rows.filter(r => r.site === filterSite);

  if (q) {
    rows = rows.filter(r =>
      r.title.toLowerCase().includes(q) ||
      SITES[r.site].name.toLowerCase().includes(q) ||
      r.url.toLowerCase().includes(q)
    );
  }

  rows.sort((a, b) => {
    const ta = a.occurredAt || 0;
    const tb = b.occurredAt || 0;

    const va =
      sortCol === "site"  ? SITES[a.site].name :
      sortCol === "title" ? a.title.toLowerCase() :
      ta;

    const vb =
      sortCol === "site"  ? SITES[b.site].name :
      sortCol === "title" ? b.title.toLowerCase() :
      tb;

    return va < vb ? -sortDir : va > vb ? sortDir : 0;
  });
  visibleRows = rows;

  const totalBadge = document.getElementById("total-badge");
  if (totalBadge) {
    totalBadge.textContent =
      rows.length === totalAll ? `${totalAll} chats` : `${rows.length} / ${totalAll}`;
  }

  if (totalAll === 0) {
    wrap.innerHTML = buildEmptyState();
    return;
  }

  if (rows.length === 0) {
    wrap.innerHTML = `
      <div class="empty">
        <div class="empty-icon">∅</div>
        <div class="empty-title">No matches</div>
        <div class="empty-sub">Try a different search or choose All. If a site's history is missing, open its history sidebar and press Refresh.</div>
      </div>`;
    return;
  }

  const arrow = col => sortCol===col ? (sortDir===1?" ↑":" ↓") : " ↕";
  const sc    = col => "sortable" + (sortCol===col ? " sorted" : "");

  let html = `
    <table>
      <thead>
        <tr>
          <th class="select-col" aria-label="Select"></th>
          <th class="${sc("site")}"  data-col="site" aria-label="Sort by site">Site</th>
          <th class="${sc("title")}" data-col="title">Title${arrow("title")}</th>
          <th class="${sc("age")}"   data-col="age" title="Last activity, when provided by the site">Activity${arrow("age")}</th>
        </tr>
      </thead>
      <tbody>
  `;

  rows.forEach((r, index) => {
    const title = q ? hl(r.title, q) : esc(r.title);
    const ts = r.occurredAt;

    html += `
      <tr data-index="${index}" data-site="${r.site}" data-url="${esc(r.url)}">
        <td class="select-col"><input type="checkbox" aria-label="Select ${esc(r.title)}" ${selectedKeys.has(chatKey(r)) ? "checked" : ""}></td>
        <td aria-label="${SITES[r.site].name}" title="${SITES[r.site].name}"><span class="chip"><img class="platform-icon" src="icons/${r.site === "chatgpt" ? "openai" : r.site}.svg" alt=""></span></td>
        <td class="title-td" title="${esc(r.title)}">${title}<span class="open-hint">dbl ↗</span></td>
        <td class="age-td">${ago(ts)}</td>
      </tr>
    `;
  });

  html += `</tbody></table>`;
  wrap.innerHTML = html;

  wrap.querySelectorAll("tbody tr").forEach(tr => {
    // Re-apply selection highlight after re-render
    if (selectedKeys.has(chatKey(visibleRows[Number(tr.dataset.index)]))) {
      tr.classList.add("selected");
    }
    tr.addEventListener("click", event => {
      if (event.detail > 1) return;
      const index = Number(tr.dataset.index);
      const chat = visibleRows[index];
      const key = chatKey(chat);
      const select = !selectedKeys.has(key);
      const anchorIndex = visibleRows.findIndex(row => chatKey(row) === selectionAnchor);
      const start = event.shiftKey && anchorIndex >= 0 ? Math.min(anchorIndex, index) : index;
      const end = event.shiftKey && anchorIndex >= 0 ? Math.max(anchorIndex, index) : index;
      for (let i = start; i <= end; i++) {
        if (select) selectedKeys.add(chatKey(visibleRows[i]));
        else selectedKeys.delete(chatKey(visibleRows[i]));
      }
      selectionAnchor = key;
      selectedChat = chat;
      updateSelection();
      updateDistillUI();
    });
    tr.addEventListener("dblclick", () => {
      // Double click — open the chat
      chrome.runtime.sendMessage({
        type: "OPEN_CHAT",
        url: tr.dataset.url,
        preferTabId: openTabs[tr.dataset.site] || null
      });
    });
  });

  wrap.querySelectorAll("th[data-col]").forEach(th => {
    th.addEventListener("click", () => {
      const col = th.dataset.col;
      if (sortCol === col) sortDir *= -1;
      else { sortCol = col; sortDir = 1; }
      render();
    });
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// EMPTY STATE
// ─────────────────────────────────────────────────────────────────────────────

function buildEmptyState() {
  const rows = Object.entries(SITES).map(([key, info]) => {
    const count  = cache[key]?.chats?.length || 0;
    const isOpen = !!openTabs[key];
    const cls    = count > 0 ? "ok" : isOpen ? "open" : "empty";
    const note   =
      count > 0 ? `${count} chats cached` :
      isOpen    ? "Tab open — scraping…" :
                  "Visit to cache";

    return `
      <a class="site-status-row" href="${info.url}" target="_blank">
        <div class="site-status-left">
          <div class="status-indicator ${cls}"></div>
          <div>
            <div class="site-status-name" style="color:${info.color}">${info.name}</div>
            <div class="site-status-note">${note}</div>
          </div>
        </div>
        <span class="open-arrow">↗</span>
      </a>
    `;
  }).join("");

  return `
    <div class="empty">
      <div class="empty-icon">🤖</div>
      <div class="empty-title">No chats cached yet</div>
      <div class="empty-sub">
        Open each AI site once while logged in. Chats are scraped automatically and saved here permanently.
      </div>
      <div class="site-status-list">${rows}</div>
    </div>
  `;
}

// ─────────────────────────────────────────────────────────────────────────────
// FOOTER
// ─────────────────────────────────────────────────────────────────────────────

function updateFooter() {
  const total = Object.values(cache).reduce((s,e) => s+(e.chats?.length||0), 0);
  const parts = Object.entries(SITES)
    .filter(([k]) => cache[k]?.chats?.length > 0)
    .map(([k,s]) => `${s.name} ${ago(cache[k].scrapedAt)}`);

  const footer = document.getElementById("footer-label");
  if (!footer) return;

  footer.textContent =
    total === 0
      ? "Open an AI site to start caching chats"
      : `${total} chats saved locally · ${parts.join(" · ")}`;
}

function updateSelection() {
  document.querySelectorAll("#table-wrap tbody tr").forEach(tr => {
    const row = visibleRows[Number(tr.dataset.index)];
    const selected = row && selectedKeys.has(chatKey(row));
    tr.classList.toggle("selected", !!selected);
    tr.querySelector('input[type="checkbox"]').checked = !!selected;
  });
  document.getElementById("selection-count").textContent = `${selectedKeys.size} selected`;
  pendingDelete = null;
  document.getElementById("delete-confirm").hidden = true;
}

function allChats() {
  return Object.entries(cache).flatMap(([site, entry]) =>
    (entry.chats || []).map(chat => ({ ...chat, site, scrapedAt: entry.scrapedAt }))
  );
}

function selectedChats() {
  return allChats().filter(chat => selectedKeys.has(chatKey(chat)));
}

function setBatchStatus(message) {
  document.getElementById("batch-status").textContent = message;
}

async function siteTab(site) {
  await refreshOpenTabs();
  if (openTabs[site]) return openTabs[site];
  const tab = await chrome.tabs.create({ url: SITES[site].url, active: true });
  if (!await waitTabComplete(tab.id)) throw new Error(`Timed out opening ${SITES[site].name}.`);
  await refreshOpenTabs();
  return tab.id;
}

async function runDeletion(chats, includePinned) {
  batchRunning = true;
  stopRequested = false;
  document.getElementById("stop-delete").disabled = false;
  document.getElementById("stop-delete").hidden = false;
  document.getElementById("review-delete").disabled = true;
  let succeeded = 0;
  let failure = "";
  const usedTabs = new Set();
  try {
    for (const chat of chats) {
      if (stopRequested) break;
      setBatchStatus(`Deleting ${succeeded + 1} of ${chats.length}: ${chat.title}`);
      const tabId = await siteTab(chat.site);
      usedTabs.add(tabId);
      if (stopRequested) break;
      const result = await chrome.runtime.sendMessage({ type: "DELETE_CHAT", tabId, chat, includePinned });
      if (!result?.ok) {
        failure = `${chat.title}: ${result?.error || "No deletion response"}`;
        break;
      }
      succeeded++;
      selectedKeys.delete(chatKey(chat));
      const key = `chats_${chat.site}`;
      const stored = await chrome.storage.local.get(key);
      if (stored[key]) {
        await chrome.storage.local.set({
          [key]: { ...stored[key], chats: stored[key].chats.filter(item => item.url !== chat.url) }
        });
      }
      updateSelection();
      if (!stopRequested) await new Promise(resolve => setTimeout(resolve, 500));
    }
  } catch (error) {
    failure = error.message;
  } finally {
    for (const tabId of usedTabs) {
      try { await chrome.runtime.sendMessage({ type: "SCRAPE_TAB", tabId }); }
      catch (error) { failure += ` Refresh failed: ${error.message}`; }
    }
    batchRunning = false;
    document.getElementById("stop-delete").disabled = true;
    document.getElementById("stop-delete").hidden = true;
    document.getElementById("review-delete").disabled = false;
    setBatchStatus(`${succeeded} deleted; ${chats.length - succeeded} not completed.${stopRequested ? " Stopped." : ""}${failure ? ` Paused: ${failure}` : ""}`);
  }
}

for (const name of ["manage", "export"]) {
  const button = document.getElementById(`${name}-toggle`);
  button.addEventListener("click", () => {
    const panel = document.getElementById(`${name}-options`);
    const open = panel.hidden;
    for (const other of ["manage", "export"]) {
      document.getElementById(`${other}-options`).hidden = true;
      document.getElementById(`${other}-toggle`).setAttribute("aria-expanded", "false");
    }
    panel.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  });
}

document.getElementById("select-visible").addEventListener("click", () => {
  visibleRows.forEach(row => selectedKeys.add(chatKey(row)));
  updateSelection();
});
document.getElementById("clear-selection").addEventListener("click", () => {
  selectedKeys.clear();
  updateSelection();
});
document.getElementById("include-pinned").addEventListener("change", updateSelection);
document.getElementById("review-delete").addEventListener("click", () => {
  if (batchRunning) return;
  const chats = selectedChats();
  if (!chats.length) return setBatchStatus("Select chats to delete first.");
  const counts = {};
  chats.forEach(chat => { counts[chat.site] = (counts[chat.site] || 0) + 1; });
  const includePinned = document.getElementById("include-pinned").checked;
  pendingDelete = { chats, includePinned };
  document.getElementById("delete-summary").textContent =
    `Permanently delete up to ${chats.length} chats? ${Object.entries(counts).map(([site, count]) => `${SITES[site].name}: ${count}`).join(", ")}\n` +
    `${chats.slice(0, 5).map(chat => `• ${chat.title}`).join("\n")}${chats.length > 5 ? "\n…" : ""}\n` +
    (includePinned ? "Pinned chats included." : "Pinned chats protected.");
  document.getElementById("delete-confirm").hidden = false;
});
document.getElementById("cancel-delete").addEventListener("click", updateSelection);
document.getElementById("confirm-delete").addEventListener("click", () => {
  if (!pendingDelete || batchRunning) return;
  const { chats, includePinned } = pendingDelete;
  pendingDelete = null;
  document.getElementById("delete-confirm").hidden = true;
  runDeletion(chats, includePinned);
});
document.getElementById("stop-delete").addEventListener("click", () => {
  stopRequested = true;
  setBatchStatus("Stopping after the current chat.");
});

async function excerptFor(chat) {
  const key = `summaries_${chat.site}`;
  const saved = await chrome.storage.local.get(key);
  if (saved[key]?.[chat.url]) return saved[key][chat.url];
  if (!DISTILL_SITES.includes(chat.site)) return "Title only — transcript unavailable";
  let tab;
  let created = false;
  try {
    const existing = (await chrome.tabs.query({})).find(t => t.url?.split("?")[0] === chat.url.split("?")[0]);
    tab = existing || await chrome.tabs.create({ url: chat.url, active: false });
    created = !existing;
    if (!existing && !await waitTabComplete(tab.id)) throw new Error("Chat load timed out");
    if (!existing) await new Promise(resolve => setTimeout(resolve, 1800));
    const result = await chrome.runtime.sendMessage({ type: "GET_TRANSCRIPT", tabId: tab.id });
    if (!result?.ok) return "Title only — transcript unavailable";
    const assistant = result.transcript.split("\n\n").find(turn => turn.startsWith("Assistant: "));
    const text = (assistant || result.transcript.split("\n\n")[0]).replace(/^(Assistant|Human):\s*/, "");
    const excerpt = text.match(/^.{1,300}?(?:[.!?](?:\s|$)|$)/)?.[0]?.trim() || text.slice(0, 300);
    const latest = await chrome.storage.local.get(key);
    await chrome.storage.local.set({ [key]: { ...latest[key], [chat.url]: excerpt } });
    return excerpt;
  } catch (error) {
    console.warn(`Transcript unavailable for ${chat.site}:`, error.message);
    return "Title only — transcript unavailable";
  } finally {
    if (created && tab) {
      try {
        const current = await chrome.tabs.get(tab.id);
        if (!current.active && current.url?.split("?")[0] === chat.url.split("?")[0]) {
          await chrome.tabs.remove(tab.id);
        }
      } catch (error) {
        console.warn("Could not close the export tab:", error.message);
      }
    }
  }
}

async function exportDigest() {
  const scope = document.getElementById("export-scope").value;
  const chats = scope === "selected" ? selectedChats() : scope === "filtered" ? visibleRows.slice() : allChats();
  if (!chats.length) return setBatchStatus("No chats in the selected export scope.");
  const button = document.getElementById("export-btn");
  button.disabled = true;
  try {
    const rich = document.getElementById("export-mode").value === "summary";
    const entries = [];
    for (const chat of chats) {
      setBatchStatus(`Preparing export ${entries.length + 1} of ${chats.length}…`);
      entries.push({
        title: chat.title, site: SITES[chat.site].name, url: chat.url,
        date: chat.occurredAt || chat.scrapedAt || null,
        summary: rich ? await excerptFor(chat) : ""
      });
    }
    const format = document.getElementById("export-format").value;
    if (format === "html") {
      const id = crypto.randomUUID();
      const key = `report_${id}`;
      await chrome.storage.session.set({ [key]: entries });
      try {
        await chrome.tabs.create({ url: chrome.runtime.getURL(`report.html?id=${id}`) });
      } catch (error) {
        await chrome.storage.session.remove(key);
        throw error;
      }
    } else {
      const lines = entries.map(entry => {
        const title = entry.title.replace(/[\r\n]+/g, " ");
        const date = entry.date ? new Date(entry.date).toLocaleString() : "Date unavailable";
        const heading = `${entry.site} | ${title} | ${date}`;
        return format === "md"
          ? `## ${heading}\n\n${entry.url}\n${entry.summary ? `\n${entry.summary}\n` : ""}`
          : `${heading}\n${entry.url}${entry.summary ? `\n${entry.summary}` : ""}`;
      });
      const blob = new Blob([lines.join("\n\n")], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `ai-chat-digest.${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
    setBatchStatus(`Export prepared: ${entries.length} chats.`);
  } catch (error) {
    setBatchStatus(`Export failed: ${error.message}`);
  } finally {
    button.disabled = false;
  }
}
document.getElementById("export-btn").addEventListener("click", exportDigest);

// ─────────────────────────────────────────────────────────────────────────────
// CHAT DISTILLER
// ─────────────────────────────────────────────────────────────────────────────

// Platforms that support distillation (must have transcript scraper in content.js)
const DISTILL_SITES = ["claude", "gemini", "perplexity", "chatgpt"];

const TIER1_PROMPT_TEMPLATE = transcript => `You are a precise summarizer. A user wants a Quick Distill of a conversation they just had.

TASK: Produce a structured summary of the conversation below. Cover:
1. The core question or goal the user was working on
2. Key conclusions or answers reached
3. Any important decisions, code, or artefacts produced
4. Open questions or next steps mentioned

Be concise. Use plain language. No filler phrases.

---CONVERSATION START---
${transcript}
---CONVERSATION END---${SEND_INSTRUCTION}`;

const TIER2_PROMPT = `Now go deeper. Produce a Deep Dive analysis of this conversation:

1. What assumptions did the user or assistant make that were never questioned?
2. What alternative approaches were NOT explored that might be worth considering?
3. What are the weakest points in the conclusions reached?
4. What would a domain expert flag as incomplete or worth revisiting?

Be direct and critical. This is for the user's own reflection, not for the assistant to defend itself.${SEND_INSTRUCTION}`;

function getActiveDistillTab() {
  // Return the first open distill-capable tab (Claude preferred over Gemini)
  for (const site of DISTILL_SITES) {
    if (openTabs[site]) return { site, tabId: openTabs[site] };
  }
  return null;
}

// Resolve once the given tab finishes loading (or after a timeout).
function waitTabComplete(tabId, timeout = 15000) {
  return new Promise(resolve => {
    let done = false;
    let timer;
    const finish = ok => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve(ok);
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === "complete") finish(true);
    };
    chrome.tabs.onUpdated.addListener(listener);
    timer = setTimeout(() => finish(false), timeout);
    chrome.tabs.get(tabId, t => {
      if (!chrome.runtime.lastError && t && t.status === "complete") finish(true);
    });
  });
}

// Make sure the selected chat is loaded in a tab; return that tab's id.
// Reuses an existing platform tab only if it is already on the same chat URL,
// otherwise opens the chat in a new tab so we read the correct conversation.
async function ensureChatTab(chat) {
  const sameUrl = (a, b) => (a || "").split("?")[0] === (b || "").split("?")[0];
  const existing = openTabs[chat.site];
  if (existing) {
    const tab = await chrome.tabs.get(existing).catch(() => null);
    if (tab && sameUrl(tab.url, chat.url)) return existing;
  }
  const tab = await chrome.tabs.create({ url: chat.url, active: true });
  if (!await waitTabComplete(tab.id)) throw new Error("Chat load timed out.");
  // Give the content script a moment to render/read the conversation DOM.
  await new Promise(r => setTimeout(r, 1800));
  await refreshOpenTabs();
  return tab.id;
}

function openSelected() {
  if (!selectedChat) {
    setDistillStatus("Select a chat from the list first.", "warn");
    return;
  }
  chrome.runtime.sendMessage({
    type: "OPEN_CHAT",
    url: selectedChat.url,
    preferTabId: openTabs[selectedChat.site] || null
  });
}

async function distill() {
  if (!selectedChat) {
    setDistillStatus("Select a chat from the list first.", "warn");
    return;
  }
  if (!DISTILL_SITES.includes(selectedChat.site)) {
    setDistillStatus(`Transcript extraction is not supported on ${SITES[selectedChat.site].name}.`, "warn");
    return;
  }

  const chat = selectedChat;
  distillState = "scraping";
  distillSite  = chat.site;
  distillTabId = null;
  updateDistillUI();
  setDistillStatus(`Opening "${chat.title}"…`);

  try {
    const tabId = await ensureChatTab(chat);
    setDistillStatus(`Reading "${chat.title}"…`);
    const resp = await chrome.runtime.sendMessage({ type: "GET_TRANSCRIPT", tabId });
    if (!resp?.ok) throw new Error(resp?.error || "Could not read conversation. Make sure a chat is open.");

    const prompt = TIER1_PROMPT_TEMPLATE(resp.transcript);
    setDistillStatus(`Got ${resp.turnCount} turns — opening new tab…`);
    distillState = "opening";
    updateDistillUI();
    await chrome.storage.local.set({
      pending_distill: { prompt, platform: chat.site, ts: Date.now() }
    });
    let tab;
    try {
      tab = await chrome.tabs.create({ url: SITES[chat.site].url, active: true });
    } catch (error) {
      await chrome.storage.local.remove("pending_distill");
      throw error;
    }
    distillTabId = tab.id;
    setDistillStatus("Tab opened — waiting for injection…");
  } catch (error) {
    distillState = "failed";
    updateDistillUI();
    setDistillStatus(`Quick Distill failed: ${error.message}`, "warn");
  }
}

async function deepDive() {
  if (!distillTabId) {
    setDistillStatus("Run Quick Distill first.", "warn");
    return;
  }

  distillState = "deepdive";
  updateDistillUI();
  setDistillStatus("Sending Deep Dive prompt…");

  // Inject directly into the tracked tab (no new tab, no storage round-trip)
  chrome.tabs.sendMessage(
    distillTabId,
    { type: "DISTILL_INJECT", prompt: TIER2_PROMPT },
    resp => {
      if (chrome.runtime.lastError || !resp?.ok) {
        distillState = "injected"; // revert to post-Tier1 state
        updateDistillUI();
        setDistillStatus(
          "Could not inject Deep Dive prompt — the tab may have navigated away.",
          "warn"
        );
        return;
      }
      distillState = "injected";
      updateDistillUI();
      setDistillStatus("Deep Dive prompt ready — press Enter or click Send.");
    }
  );
}

function updateDistillUI() {
  const distillBtn  = document.getElementById("distill-btn");
  const deepDiveBtn = document.getElementById("deepdive-btn");
  if (!distillBtn || !deepDiveBtn) return;

  const openBtn = document.getElementById("open-btn");
  if (openBtn) openBtn.disabled = !selectedChat;

  distillBtn.disabled  = false;
  deepDiveBtn.disabled = true;
  distillBtn.classList.remove("loading");
  deepDiveBtn.classList.remove("loading");

  // No distillable chat selected
  const canDistill = selectedChat && DISTILL_SITES.includes(selectedChat.site);
  if (!canDistill && distillState === "idle") {
    distillBtn.disabled = true;
    return;
  }

  switch (distillState) {
    case "scraping":
    case "opening":
      distillBtn.disabled = true;
      distillBtn.classList.add("loading");
      break;
    case "injected":
      deepDiveBtn.disabled = false;
      break;
    case "deepdive":
      deepDiveBtn.disabled = true;
      deepDiveBtn.classList.add("loading");
      break;
    case "failed":
      distillBtn.disabled = false;
      break;
    case "idle":
    default:
      break;
  }
}

function setDistillStatus(msg, level = "info") {
  const el = document.getElementById("distill-status");
  if (!el) return;
  el.textContent = msg;
  el.className = "distill-status " + level;
  el.style.display = msg ? "block" : "none";
}

// ─────────────────────────────────────────────────────────────────────────────
// EVENTS
// ─────────────────────────────────────────────────────────────────────────────

document.getElementById("search").addEventListener("input", e => {
  searchQ = e.target.value;
  render();
});

document.getElementById("site-row").addEventListener("click", e => {
  const pill = e.target.closest(".pill[data-site]");
  if (!pill) return;
  focusedSiteRequest++;
  setSiteFilter(pill.dataset.site);
});

async function refreshHistories(silentIfNoTabs = false) {
  const btn = document.getElementById("refresh-btn");
  if (btn.disabled) return;
  btn.disabled = true;
  btn.classList.add("spinning");
  try {
    const tabs = await chrome.tabs.query({});
    const aiTabs = Object.values(SITES).map(site =>
      tabs.filter(tab => tabMatchesSite(tab, site)).sort((a, b) =>
        Number(!!b.active) - Number(!!a.active) || (b.lastAccessed || 0) - (a.lastAccessed || 0)
      )[0]
    ).filter(Boolean);
    if (!aiTabs.length) {
      if (!silentIfNoTabs) setBatchStatus("No supported AI site is open. Open a site, then try Refresh.");
      return;
    }
    setBatchStatus("Refreshing open sites…");
    const results = await Promise.all(aiTabs.map(async tab => {
      const site = Object.values(SITES).find(info => tabMatchesSite(tab, info));
      try {
        const result = await chrome.runtime.sendMessage({ type: "SCRAPE_TAB", tabId: tab.id });
        return result?.ok
          ? `${site.name}: ${result.count} found${result.warning ? `; ${result.warning}` : ""}`
          : `${site.name}: ${result?.error || "No response; reload the site tab."}`;
      } catch (error) {
        return `${site.name}: ${error.message}`;
      }
    }));
    setBatchStatus(results.join(" · "));
  } catch (error) {
    setBatchStatus(`Refresh failed: ${error.message}`);
  } finally {
    btn.classList.remove("spinning");
    btn.disabled = false;
  }
}
document.getElementById("refresh-btn").addEventListener("click", () => refreshHistories());


// ─────────────────────────────────────────────────────────────────────────────
// UTILS
// ─────────────────────────────────────────────────────────────────────────────

function ago(ts) {
  if (!ts) return "—";
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s/60)}m ago`;
  if (s < 86400) return `${Math.floor(s/3600)}h ago`;
  return `${Math.floor(s/86400)}d ago`;
}

function esc(s) {
  return String(s)
    .replace(/&/g,"&amp;")
    .replace(/</g,"&lt;")
    .replace(/>/g,"&gt;")
    .replace(/"/g,"&quot;");
}

function hl(text, q) {
  const i = text.toLowerCase().indexOf(q);
  if (i === -1) return esc(text);
  return (
    esc(text.slice(0,i)) +
    `<mark>${esc(text.slice(i,i+q.length))}</mark>` +
    esc(text.slice(i+q.length))
  );
}

document.getElementById("open-btn")?.addEventListener("click", () => openSelected());
document.getElementById("distill-btn")?.addEventListener("click", () => distill());
document.getElementById("deepdive-btn")?.addEventListener("click", () => deepDive());

init();

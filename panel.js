// panel.js — v14 (Chat Distiller: Tier 1 Quick Distill + Tier 2 Deep Dive)

const SITES = {
  claude:     { name:"Claude",     color:"#d4956a", url:"https://claude.ai",               hosts:["claude.ai"] },
  gemini:     { name:"Gemini",     color:"#5b9cf6", url:"https://gemini.google.com",       hosts:["gemini.google.com"] },
  perplexity: { name:"Perplexity", color:"#20b8cd", url:"https://www.perplexity.ai",       hosts:["www.perplexity.ai","perplexity.ai"] }
};

function tabMatchesSite(tab, info) {
  const url = tab.url || "";
  return info.hosts.some(host => url.includes(host));
}


let cache      = {};
let openTabs   = {};
let filterSite = "all";
let sortCol    = "site";
let sortDir    = 1;
let searchQ    = "";

// Appended to every injected prompt so the user knows the final action.
const SEND_INSTRUCTION = "\n\n(When ready, press Enter / click Send to run this.)";

// Distiller state
let distillTabId  = null;
let distillSite   = null;
let distillState  = "idle";

// Selected chat (for distiller targeting)
let selectedChat  = null;  // { site, url, title } | null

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

  setInterval(refreshOpenTabs, 4000);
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
      return;
    }

    const count = cache[site]?.chats?.length || 0;
    pill.classList.toggle("cached", count > 0);
    pill.classList.toggle("active", filterSite === site);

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
    const ta = a.occurredAt || a.scrapedAt || 0;
    const tb = b.occurredAt || b.scrapedAt || 0;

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
        <div class="empty-sub">Try a different search term or clear the site filter.</div>
      </div>`;
    return;
  }

  const arrow = col => sortCol===col ? (sortDir===1?" ↑":" ↓") : " ↕";
  const sc    = col => "sortable" + (sortCol===col ? " sorted" : "");

  let html = `
    <table>
      <thead>
        <tr>
          <th class="${sc("site")}"  data-col="site">Site${arrow("site")}</th>
          <th class="${sc("title")}" data-col="title">Title${arrow("title")}</th>
          <th class="${sc("age")}"   data-col="age">Saved${arrow("age")}</th>
        </tr>
      </thead>
      <tbody>
  `;

  rows.forEach(r => {
    const title = q ? hl(r.title, q) : esc(r.title);
    const ts = r.occurredAt || r.scrapedAt;

    html += `
      <tr data-site="${r.site}" data-url="${esc(r.url)}">
        <td><span class="chip"><span class="chip-dot"></span>${SITES[r.site].name}</span></td>
        <td class="title-td" title="${esc(r.title)}">${title}<span class="open-hint">dbl ↗</span></td>
        <td class="age-td">${ago(ts)}</td>
      </tr>
    `;
  });

  html += `</tbody></table>`;
  wrap.innerHTML = html;

  wrap.querySelectorAll("tbody tr").forEach(tr => {
    // Re-apply selection highlight after re-render
    if (selectedChat && tr.dataset.url === selectedChat.url) {
      tr.classList.add("selected");
    }
    tr.addEventListener("click", () => {
      // Single click — select the row for distilling
      wrap.querySelectorAll("tbody tr.selected").forEach(r => r.classList.remove("selected"));
      tr.classList.add("selected");
      selectedChat = {
        site: tr.dataset.site,
        url:  tr.dataset.url,
        title: tr.querySelector(".title-td")?.textContent?.replace("↗","").trim() || ""
      };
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

// ─────────────────────────────────────────────────────────────────────────────
// CHAT DISTILLER
// ─────────────────────────────────────────────────────────────────────────────

// Platforms that support distillation (must have transcript scraper in content.js)
const DISTILL_SITES = ["claude", "gemini"];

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
    const finish = ok => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      resolve(ok);
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === "complete") finish(true);
    };
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId, t => {
      if (!chrome.runtime.lastError && t && t.status === "complete") finish(true);
    });
    setTimeout(() => finish(false), timeout);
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
  await waitTabComplete(tab.id);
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
    setDistillStatus(`Distill only works on Claude and Gemini chats.`, "warn");
    return;
  }

  distillState = "scraping";
  distillSite  = selectedChat.site;
  distillTabId = null;
  updateDistillUI();
  setDistillStatus(`Opening "${selectedChat.title}"…`);

  // Step 0: ensure the selected chat is loaded in a tab (auto-open if needed).
  const tabId = await ensureChatTab(selectedChat);
  if (!tabId) {
    distillState = "failed";
    updateDistillUI();
    setDistillStatus("Could not open the chat to read it.", "warn");
    return;
  }
  setDistillStatus(`Reading "${selectedChat.title}"…`);

  // Step 1: get transcript from the chat tab
  chrome.runtime.sendMessage(
    { type: "GET_TRANSCRIPT", tabId },
    async resp => {
      if (chrome.runtime.lastError || !resp?.ok) {
        distillState = "failed";
        updateDistillUI();
        setDistillStatus(
          resp?.error || "Could not read conversation. Make sure a chat is open.",
          "warn"
        );
        return;
      }

      // Step 2: assemble prompt
      const prompt = TIER1_PROMPT_TEMPLATE(resp.transcript);
      setDistillStatus(`Got ${resp.turnCount} turns — opening new tab…`);
      distillState = "opening";
      updateDistillUI();

      // Step 3: write pending_distill BEFORE opening the tab
      // (content script checks storage on load)
      await chrome.storage.local.set({
        pending_distill: {
          prompt,
          platform: distillSite,
          ts: Date.now()
        }
      });

      // Step 4: open new tab on the same platform
      const platformUrl = SITES[distillSite].url;
      chrome.tabs.create({ url: platformUrl, active: true }, tab => {
        distillTabId = tab.id;
        setDistillStatus("Tab opened — waiting for injection…");
        // distillState stays "opening" until distill_inject_result fires
      });
    }
  );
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
      setDistillStatus("Deep Dive prompt sent.");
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
  filterSite = pill.dataset.site;
  updatePills();
  render();
});

document.getElementById("refresh-btn").addEventListener("click", async () => {
  const btn = document.getElementById("refresh-btn");
  btn.classList.add("spinning");

  const tabs = await chrome.tabs.query({});
  const aiTabs = tabs.filter(t =>
    Object.values(SITES).some(s => tabMatchesSite(t, s))
  );

  if (aiTabs.length === 0) {
    const footer = document.getElementById("footer-label");
    if (footer) footer.textContent = "No AI sites are open — open one and try again";
    btn.classList.remove("spinning");
    return;
  }

  aiTabs.forEach(tab =>
    chrome.runtime.sendMessage({ type: "SCRAPE_TAB", tabId: tab.id })
  );

  setTimeout(() => btn.classList.remove("spinning"), 4000);
});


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

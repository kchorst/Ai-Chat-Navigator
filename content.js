// content.js — AI Chat Navigator
// Runs on claude.ai, gemini.google.com, www.perplexity.ai
// Responsibilities:
//   1. List scraping  -> chrome.storage.local.chats_<site>
//   2. Transcript reading (GET_TRANSCRIPT)        [Claude + Gemini + Perplexity]
//   3. Prompt injection into the composer (DISTILL_INJECT + pending_distill)
//   4. Message router for the side panel / background worker

(function () {
  const HOST = window.location.hostname;

  const HOSTS = {
    "claude.ai": "claude", "gemini.google.com": "gemini",
    "www.perplexity.ai": "perplexity", "chatgpt.com": "chatgpt",
    "copilot.microsoft.com": "copilot", "copilot.com": "copilot"
  };
  const SITE = HOSTS[HOST];

  if (!SITE) return;

  // Platforms whose transcript can be read for Distill/Deep Dive.
  const DISTILL_CAPABLE = ["claude", "gemini", "perplexity", "chatgpt"];

  // Guard against double-injection of this content script.
  if (window.__aiNavLoaded) return;
  window.__aiNavLoaded = true;

  // ───────────────────────────────────────────────────────────────────────────
  // UTILITIES
  // ───────────────────────────────────────────────────────────────────────────

  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();

  function querySelectorAllDeep(selector, root = document) {
    const result = Array.from(root.querySelectorAll(selector));
    for (const element of root.querySelectorAll("*")) {
      if (element.shadowRoot) result.push(...querySelectorAllDeep(selector, element.shadowRoot));
    }
    return result;
  }

  const PLATFORM_ADAPTERS = {
    claude: { listChats: scrapeClaude, getTranscript: getTranscriptClaude, composer: 'div.ProseMirror[contenteditable="true"], div[contenteditable="true"][role="textbox"]' },
    gemini: { listChats: scrapeGemini, getTranscript: getTranscriptGemini, composer: '.ql-editor[contenteditable="true"], rich-textarea div[contenteditable="true"]' },
    perplexity: { listChats: scrapePerplexity, getTranscript: getTranscriptPerplexity, composer: 'textarea, div[contenteditable="true"][role="textbox"]' },
    chatgpt: { listChats: scrapeChatGPT, getTranscript: getTranscriptChatGPT, composer: '#prompt-textarea, textarea, [contenteditable="true"][role="textbox"]' },
    copilot: { links: 'a[href*="/chats/"], a[href*="/chat/"]', deep: true, composer: 'textarea, [contenteditable="true"][role="textbox"]' }
  };

  async function saveChats(chats, { merge = false } = {}) {
    if (!Array.isArray(chats) || chats.length === 0) return 0;
    // De-dupe by URL, keep first occurrence (DOM order ~ recency).
    const seen = new Set();
    const deduped = [];
    for (const c of chats) {
      if (!c.url || seen.has(c.url)) continue;
      seen.add(c.url);
      deduped.push(c);
    }
    const observed = deduped.length;
    if (merge) {
      const key = `chats_${SITE}`;
      const stored = await chrome.storage.local.get(key);
      for (const chat of stored[key]?.chats || []) {
        if (!chat.url || seen.has(chat.url)) continue;
        try {
          const url = new URL(chat.url);
          if (url.protocol !== "https:" || HOSTS[url.hostname] !== SITE) continue;
        } catch { continue; }
        seen.add(chat.url);
        deduped.push(chat);
      }
    }
    await chrome.storage.local.set({
      [`chats_${SITE}`]: { chats: deduped, scrapedAt: Date.now() }
    });
    return observed;
  }

  function waitForElement(getEl, { timeout = 8000, interval = 250 } = {}) {
    return new Promise((resolve) => {
      const found = getEl();
      if (found) return resolve(found);
      const start = Date.now();
      const timer = setInterval(() => {
        const el = getEl();
        if (el) {
          clearInterval(timer);
          resolve(el);
        } else if (Date.now() - start > timeout) {
          clearInterval(timer);
          resolve(null);
        }
      }, interval);
    });
  }

  // Collect elements matching any selector, ordered by DOM position.
  function collectOrdered(selectors) {
    const nodes = [];
    selectors.forEach((sel) => {
      document.querySelectorAll(sel).forEach((n) => nodes.push(n));
    });
    nodes.sort((a, b) => {
      const pos = a.compareDocumentPosition(b);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
    return nodes;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // LIST SCRAPERS
  // ───────────────────────────────────────────────────────────────────────────

  let claudeApiChats = [];
  let claudeLastAttempt = 0;
  let claudeComplete = false;
  let claudeWarning = "";

  async function scrapeClaude(force = false) {
    if (force || Date.now() - claudeLastAttempt >= 60000) {
      claudeLastAttempt = Date.now();
      const chats = [];
      let complete = true;
      try {
        const orgRes = await fetch("/api/organizations", {
          credentials: "include",
          headers: { accept: "application/json" }
        });
        if (!orgRes.ok) throw new Error(`orgs ${orgRes.status}`);
        const orgs = await orgRes.json();
        const organizations = (Array.isArray(orgs) ? orgs : [orgs]).filter(org => org?.uuid);
        if (!organizations.length) throw new Error("No Claude organization was found.");
        for (const org of organizations) {
          try {
            const listRes = await fetch(
              `/api/organizations/${encodeURIComponent(org.uuid)}/chat_conversations`,
              { credentials: "include", headers: { accept: "application/json" } }
            );
            if (!listRes.ok) throw new Error(`list ${listRes.status}`);
            const data = await listRes.json();
            const list = Array.isArray(data) ? data : (data.chats || data.conversations || []);
            if (!Array.isArray(list)) throw new Error("Unexpected conversation list.");
            for (const item of list.filter(it => it && it.uuid)) {
              const timestamp = new Date(item.updated_at || item.created_at || "").getTime();
              chats.push({
                title: clean(item.name) || "Untitled",
                url: `https://claude.ai/chat/${item.uuid}`,
                occurredAt: Number.isFinite(timestamp) ? timestamp : null
              });
            }
          } catch (error) {
            complete = false;
            console.warn("Could not read one Claude organization:", error.message);
          }
        }
      } catch (err) {
        complete = false;
        console.warn("Could not read Claude's conversation API:", err.message);
      }
      claudeApiChats = chats;
      claudeComplete = complete;
      claudeWarning = complete ? "" : "History API unavailable or incomplete; showing available sidebar or partial results.";
    }
    const byUrl = new Map(claudeApiChats.map(chat => [chat.url, chat]));
    for (const chat of scrapeClaudeDOM()) {
      if (!byUrl.has(chat.url)) byUrl.set(chat.url, chat);
    }
    const combined = Array.from(byUrl.values());
    return saveChats(combined, { merge: !claudeComplete });
  }

  function scrapeClaudeDOM() {
    const out = [];
    document.querySelectorAll('a[href*="/chat/"]').forEach((a) => {
      const title = clean(a.innerText || a.textContent);
      const href = a.href;
      if (title.length > 2 && /\/chat\/[0-9a-f-]{8,}/i.test(href)) {
        out.push({ title, url: href.split("?")[0], occurredAt: null });
      }
    });
    return out;
  }

  function historyLinks(selector, pathPattern, titleSelector = null) {
    let nodes = Array.from(document.querySelectorAll(selector));
    if (!nodes.length) nodes = querySelectorAllDeep(selector);
    const chats = [];
    for (const node of nodes) {
      let url;
      try { url = new URL(node.href, location.href); }
      catch { continue; }
      if (url.protocol !== "https:" || url.hostname !== HOST || !pathPattern.test(url.pathname)) continue;
      const titleNode = titleSelector && node.querySelector(titleSelector);
      const title = clean(titleNode?.innerText || titleNode?.textContent) ||
        clean(node.innerText || node.textContent) ||
        clean(node.getAttribute("aria-label")) || clean(node.getAttribute("title"));
      if (!title) continue;
      url.search = "";
      url.hash = "";
      chats.push({ title, url: url.href, occurredAt: null });
    }
    return chats;
  }

  async function scrapeGemini() {
    return saveChats(historyLinks('a[href*="/app/"]', /^\/app\/[^/]+\/?$/, ".conversation-title"), { merge: true });
  }

  async function scrapePerplexity() {
    return saveChats(historyLinks('a[href*="/search/"]', /^\/search\/[^/]+\/?$/), { merge: true });
  }

  let chatGptApiChats = [];
  let chatGptLastAttempt = 0;
  let chatGptComplete = false;
  let chatGptWarning = "";

  async function scrapeChatGPT(force = false) {
    let byUrl = new Map(chatGptApiChats.map(chat => [chat.url, chat]));
    let complete = false;
    if (force || Date.now() - chatGptLastAttempt >= 60000) {
      chatGptLastAttempt = Date.now();
      const fresh = new Map();
      try {
        const sessionResponse = await fetch("/api/auth/session", { credentials: "include" });
        if (!sessionResponse.ok) throw new Error(`session ${sessionResponse.status}`);
        const session = await sessionResponse.json();
        if (typeof session.accessToken !== "string" || !session.accessToken) {
          throw new Error("No authenticated session token.");
        }
        const limit = 100;
        let previousPage = null;
        for (let offset = 0; ; offset += limit) {
          const response = await fetch(`/backend-api/conversations?offset=${offset}&limit=${limit}&order=updated`, {
            credentials: "include",
            headers: { authorization: `Bearer ${session.accessToken}`, accept: "application/json" }
          });
          if (!response.ok) throw new Error(`conversation list ${response.status}`);
          const data = await response.json();
          if (!Array.isArray(data.items)) throw new Error("Unexpected conversation list.");
          const page = JSON.stringify(data.items.map(item => item?.id));
          if (offset > 0 && data.items.length && page === previousPage) {
            throw new Error("Conversation list pagination repeated; using results already retrieved.");
          }
          previousPage = page;
          for (const item of data.items) {
            if (!item || typeof item.id !== "string" || !item.id || item.is_visible === false) continue;
            const value = item.update_time || item.create_time;
            const timestamp = typeof value === "number" ? value * 1000 : Date.parse(value);
            const url = `https://chatgpt.com/c/${encodeURIComponent(item.id)}`;
            fresh.set(url, {
              title: typeof item.title === "string" ? clean(item.title) || "Untitled" : "Untitled",
              url,
              occurredAt: Number.isFinite(timestamp) ? timestamp : null
            });
          }
          if (data.items.length < limit || (typeof data.total === "number" && offset + data.items.length >= data.total)) break;
        }
        chatGptApiChats = Array.from(fresh.values());
        byUrl = new Map(fresh);
        complete = true;
        chatGptComplete = true;
        chatGptWarning = "";
      } catch (error) {
        chatGptComplete = false;
        chatGptApiChats = Array.from(fresh.values());
        byUrl = new Map(fresh);
        chatGptWarning = `History API unavailable (${error.message}); showing available sidebar or partial results.`;
        console.warn("ChatGPT history API unavailable:", error.message);
      }
    } else {
      complete = chatGptComplete;
    }
    for (const chat of historyLinks('a[href*="/c/"]', /^\/c\/[^/]+\/?$/)) {
      if (!byUrl.has(chat.url)) byUrl.set(chat.url, chat);
    }
    return saveChats(Array.from(byUrl.values()), { merge: !complete });
  }

  async function scrapeCurrentSite(force = false) {
    const adapter = PLATFORM_ADAPTERS[SITE];
    if (adapter.listChats) return adapter.listChats(force);
    const nodes = adapter.deep ? querySelectorAllDeep(adapter.links) : document.querySelectorAll(adapter.links);
    const chats = Array.from(nodes, a => ({
      title: clean(a.innerText || a.textContent || a.getAttribute("aria-label")),
      url: a.href && a.href.split("?")[0].split("#")[0],
      occurredAt: null
    })).filter(chat => chat.title && chat.url && new URL(chat.url).hostname === HOST);
    return saveChats(chats, { merge: true });
  }

  let scrapeInFlight = null;
  function runScrape(force = false) {
    if (!scrapeInFlight) {
      scrapeInFlight = scrapeCurrentSite(force).finally(() => { scrapeInFlight = null; });
    }
    return scrapeInFlight;
  }

  function startAutoScrape() {
    const scrape = () => runScrape().catch(error => console.warn("Chat refresh failed:", error.message));
    scrape();
    [1500, 4000, 8000].forEach((t) => setTimeout(scrape, t));

    if (!window.__aiNavObserver) {
      let debounce = null;
      window.__aiNavObserver = new MutationObserver(() => {
        clearTimeout(debounce);
        debounce = setTimeout(scrape, 1200);
      });
      window.__aiNavObserver.observe(document.body, {
        childList: true,
        subtree: true
      });
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // TRANSCRIPT READERS
  // ───────────────────────────────────────────────────────────────────────────

  function getTranscriptClaude() {
    const turns = [];
    const nodes = collectOrdered([
      '[data-testid="user-message"]',
      ".font-user-message",
      ".font-claude-message"
    ]);
    nodes.forEach((n) => {
      const text = clean(n.innerText);
      if (!text) return;
      const isUser =
        n.matches('[data-testid="user-message"]') ||
        n.classList.contains("font-user-message");
      turns.push(`${isUser ? "Human" : "Assistant"}: ${text}`);
    });
    return turns;
  }

  function getTranscriptGemini() {
    const turns = [];
    const nodes = collectOrdered([
      "user-query",
      ".query-text",
      "model-response",
      ".model-response-text",
      "message-content"
    ]);
    nodes.forEach((n) => {
      const text = clean(n.innerText);
      if (!text) return;
      const tag = n.tagName.toLowerCase();
      const isUser = tag === "user-query" || n.classList.contains("query-text");
      turns.push(`${isUser ? "Human" : "Assistant"}: ${text}`);
    });
    return turns;
  }

  function getTranscriptPerplexity() {
    const turns = [];
    const nodes = collectOrdered([
      'h1',                    // Initial user query is often an h1
      '.whitespace-pre-wrap',  // Follow-up user queries often use this Tailwind class
      '.prose'                 // AI responses are rendered as markdown inside .prose
    ]);

    let lastText = "";

    nodes.forEach((n) => {
      // Prevent capturing nested nodes (e.g., if a '.prose' container holds a matched child)
      if (n.parentElement && n.parentElement.closest('.prose') && !n.classList.contains('prose')) {
        return;
      }

      const text = clean(n.innerText || n.textContent);
      if (!text || text.length < 2 || text === lastText) return;

      const isAI = n.classList.contains('prose');
      turns.push(`${isAI ? "Assistant" : "Human"}: ${text}`);
      lastText = text;
    });

    return turns;
  }

  function getTranscriptChatGPT() {
    return Array.from(document.querySelectorAll('[data-message-author-role]'))
      .map(node => {
        const role = node.getAttribute("data-message-author-role");
        const text = clean(node.innerText || node.textContent);
        return text && (role === "user" || role === "assistant")
          ? `${role === "user" ? "Human" : "Assistant"}: ${text}` : "";
      }).filter(Boolean);
  }

  function getTranscript() {
    const turns = PLATFORM_ADAPTERS[SITE].getTranscript?.() || [];

    if (!turns.length) {
      return { ok: false, error: "Could not read any messages on this page." };
    }
    return {
      ok: true,
      transcript: turns.join("\n\n"),
      turnCount: turns.length
    };
  }

  // ───────────────────────────────────────────────────────────────────────────
  // COMPOSER INJECTION
  // ───────────────────────────────────────────────────────────────────────────

  function getComposer() {
    const adapter = PLATFORM_ADAPTERS[SITE];
    return adapter.deep
      ? querySelectorAllDeep(adapter.composer)[0] || null
      : document.querySelector(adapter.composer);
  }

  function setComposerText(el, text) {
    el.focus();
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value"
      )?.set;
      if (setter) setter.call(el, text);
      else el.value = text;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    }
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      const inserted = document.execCommand("insertText", false, text);
      if (!inserted) {
        el.textContent = text;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text }));
      }
    } catch (e) {
      el.textContent = text;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text }));
    }
    return true;
  }

  async function injectPrompt(prompt) {
    const el = await waitForElement(getComposer, { timeout: 10000 });
    if (!el) return { ok: false, reason: "Composer not found on the page." };
    setComposerText(el, prompt);
    return { ok: true };
  }

  function checkPendingDistill() {
    chrome.storage.local.get("pending_distill", (data) => {
      const pending = data.pending_distill;
      if (!pending || pending.platform !== SITE) return;
      if (Date.now() - (pending.ts || 0) > 60000) {
        chrome.storage.local.remove("pending_distill");
        return;
      }
      injectPrompt(pending.prompt).then((res) => {
        chrome.storage.local.set({
          distill_inject_result: {
            ok: res.ok,
            reason: res.reason || null,
            prompt: res.ok ? null : pending.prompt
          }
        });
        chrome.storage.local.remove("pending_distill");
      });
    });
  }

  function visible(element) {
    return element.isConnected && element.getClientRects().length > 0;
  }

  function label(element) {
    return clean(element.getAttribute("aria-label") || element.innerText || element.textContent).toLowerCase();
  }

  async function deleteChat(chat, includePinned) {
    if (!chat || typeof chat.url !== "string" || typeof chat.title !== "string" || !chat.title) {
      return { ok: false, error: "Chat identity is missing." };
    }
    let url;
    try { url = new URL(chat.url); } catch { return { ok: false, error: "Invalid chat URL." }; }
    if (url.hostname !== HOST || url.protocol !== "https:") {
      return { ok: false, error: "Chat URL does not match this site." };
    }
    const links = querySelectorAllDeep("a[href]").filter(a =>
      visible(a) && a.href.split("?")[0].split("#")[0] === url.href.split("?")[0].split("#")[0]
    );
    if (links.length !== 1) return { ok: false, error: "Chat row is missing or ambiguous; open its history first." };
    const row = links[0].closest('li, [role="listitem"], [data-testid*="conversation"], [data-testid*="chat"]');
    if (!row || !clean(row.innerText || row.textContent).includes(chat.title)) {
      return { ok: false, error: "Could not verify the chat row." };
    }
    const triggers = Array.from(row.querySelectorAll('button, [role="button"]'))
      .filter(el => visible(el) && /\b(more|options|menu)\b/i.test(label(el)));
    if (triggers.length !== 1) return { ok: false, error: "Chat menu is missing or ambiguous." };
    const existing = new Set(querySelectorAllDeep('[role="menu"], [role="dialog"]').filter(visible));
    triggers[0].click();
    const menu = await waitForElement(() => {
      const menus = querySelectorAllDeep('[role="menu"]').filter(el => visible(el) && !existing.has(el));
      return menus.length === 1 ? menus[0] : null;
    }, { timeout: 3500 });
    if (!menu) return { ok: false, error: "Could not identify the chat menu." };
    const items = Array.from(menu.querySelectorAll('button, [role="menuitem"]')).filter(visible);
    const pin = items.filter(el => /^(pin|pin chat|pin conversation|unpin|unpin chat|unpin conversation)$/i.test(label(el)));
    if (pin.length !== 1) return { ok: false, error: "Pinned state could not be verified." };
    if (/^unpin/.test(label(pin[0])) && !includePinned) return { ok: false, error: "Pinned chat protected." };
    const deletes = items.filter(el => /^(delete|delete chat|delete conversation)$/i.test(label(el)));
    if (deletes.length !== 1) return { ok: false, error: "Delete action is missing or ambiguous." };
    deletes[0].click();
    const dialog = await waitForElement(() => {
      const dialogs = querySelectorAllDeep('[role="dialog"], dialog').filter(el => visible(el) && !existing.has(el));
      return dialogs.length === 1 ? dialogs[0] : null;
    }, { timeout: 3500 });
    if (!dialog || !clean(dialog.innerText || dialog.textContent).includes(chat.title)) {
      return { ok: false, error: "Deletion confirmation did not identify this chat. The provider may already have deleted it; check before retrying." };
    }
    const buttons = Array.from(dialog.querySelectorAll('button, [role="button"]'))
      .filter(el => visible(el) && /^(delete|delete chat|delete conversation)$/i.test(label(el)));
    if (buttons.length !== 1) return { ok: false, error: "Confirmation button is missing or ambiguous. Check the provider before retrying." };
    buttons[0].click();
    const detached = await waitForElement(() => !row.isConnected, { timeout: 3500 });
    if (!detached) return { ok: false, error: "Deletion could not be verified; check the provider before retrying." };
    return { ok: true };
  }

  // ───────────────────────────────────────────────────────────────────────────
  // MESSAGE ROUTER
  // ───────────────────────────────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    switch (msg && msg.type) {
      case "AI_NAV_PING":
        sendResponse({ ok: true, site: SITE });
        return false;

      case "SCRAPE_NOW":
        runScrape(true).then(count => sendResponse(count
          ? { ok: true, site: SITE, count, warning: SITE === "chatgpt" ? chatGptWarning : SITE === "claude" ? claudeWarning : "" }
          : { ok: false, site: SITE, error: "No history found. Open the history sidebar and reload this site tab; existing cache was kept." }),
        error => sendResponse({ ok: false, site: SITE, error: error.message }));
        return true;

      case "GET_TRANSCRIPT":
        if (!DISTILL_CAPABLE.includes(SITE)) {
          sendResponse({ ok: false, error: `Distill is not supported on ${SITE} yet.` });
          return false;
        }
        sendResponse(getTranscript());
        return false;

      case "DISTILL_INJECT":
        injectPrompt(msg.prompt).then((res) => sendResponse(res));
        return true;

      case "DELETE_CHAT":
        deleteChat(msg.chat, msg.includePinned === true)
          .then(sendResponse, err => sendResponse({ ok: false, error: err.message }));
        return true;

      case "GET_DIAGNOSTIC":
        sendResponse({
          site: SITE,
          url: location.href,
          composerFound: !!getComposer(),
          transcriptTurns: DISTILL_CAPABLE.includes(SITE)
            ? (getTranscript().turnCount || 0)
            : 0
        });
        return false;
    }
    return false;
  });

  window.addEventListener("AI_NAV_SCRAPE", () => {
    runScrape().catch(error => console.warn("Chat refresh failed:", error.message));
  });

  // ───────────────────────────────────────────────────────────────────────────
  // BOOT
  // ───────────────────────────────────────────────────────────────────────────

  startAutoScrape();
  checkPendingDistill();
})();
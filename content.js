// content.js — AI Chat Navigator
// Runs on claude.ai, gemini.google.com, www.perplexity.ai
// Responsibilities:
//   1. List scraping  -> chrome.storage.local.chats_<site>
//   2. Transcript reading (GET_TRANSCRIPT)        [Claude + Gemini]
//   3. Prompt injection into the composer (DISTILL_INJECT + pending_distill)
//   4. Message router for the side panel / background worker

(function () {
  const HOST = window.location.hostname;

  const SITE =
    HOST.includes("claude.ai")          ? "claude" :
    HOST.includes("gemini.google.com")  ? "gemini" :
    HOST.includes("perplexity.ai")      ? "perplexity" :
    null;

  if (!SITE) return;

  // Platforms whose transcript can be read for Distill/Deep Dive.
  const DISTILL_CAPABLE = ["claude", "gemini"];

  // Guard against double-injection of this content script.
  if (window.__aiNavLoaded) return;
  window.__aiNavLoaded = true;

  // ───────────────────────────────────────────────────────────────────────────
  // UTILITIES
  // ───────────────────────────────────────────────────────────────────────────

  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();

  function saveChats(chats) {
    if (!Array.isArray(chats) || chats.length === 0) return;
    // De-dupe by URL, keep first occurrence (DOM order ~ recency).
    const seen = new Set();
    const deduped = [];
    for (const c of chats) {
      if (!c.url || seen.has(c.url)) continue;
      seen.add(c.url);
      deduped.push(c);
    }
    chrome.storage.local.set({
      [`chats_${SITE}`]: { chats: deduped, scrapedAt: Date.now() }
    });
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

  // Claude — direct same-origin API call (cookies are sent automatically).
  // This replaces the old isolated-world fetch() override, which never saw the
  // page's real network requests.
  async function scrapeClaude() {
    try {
      const orgRes = await fetch("/api/organizations", {
        credentials: "include",
        headers: { accept: "application/json" }
      });
      if (!orgRes.ok) throw new Error(`orgs ${orgRes.status}`);
      const orgs = await orgRes.json();
      const org = Array.isArray(orgs)
        ? orgs.find((o) => o && o.uuid)
        : (orgs && orgs.uuid ? orgs : null);
      if (!org) throw new Error("no org uuid");

      const listRes = await fetch(
        `/api/organizations/${org.uuid}/chat_conversations`,
        { credentials: "include", headers: { accept: "application/json" } }
      );
      if (!listRes.ok) throw new Error(`list ${listRes.status}`);
      const data = await listRes.json();
      const list = Array.isArray(data) ? data : (data.chats || data.conversations || []);

      const chats = list
        .filter((it) => it && it.uuid)
        .map((it) => ({
          title: clean(it.name) || "Untitled",
          url: `https://claude.ai/chat/${it.uuid}`,
          occurredAt: new Date(it.updated_at || it.created_at || Date.now()).getTime()
        }));

      if (chats.length) {
        saveChats(chats);
        return chats.length;
      }
      throw new Error("empty list");
    } catch (err) {
      // Fallback: scrape the sidebar DOM for /chat/ links.
      return scrapeClaudeDOM();
    }
  }

  function scrapeClaudeDOM() {
    const out = [];
    document.querySelectorAll('a[href*="/chat/"]').forEach((a) => {
      const title = clean(a.innerText || a.textContent);
      const href = a.href;
      if (title.length > 2 && /\/chat\/[0-9a-f-]{8,}/i.test(href)) {
        out.push({ title, url: href.split("?")[0], occurredAt: Date.now() });
      }
    });
    saveChats(out);
    return out.length;
  }

  // Gemini — sidebar DOM scrape.
  function scrapeGemini() {
    const out = [];
    document.querySelectorAll('a[href*="/app/"]').forEach((el) => {
      const title = clean(el.innerText || el.textContent);
      if (
        title.length > 3 &&
        !/^(recent|today|yesterday|previous|chats|gems?)$/i.test(title)
      ) {
        out.push({ title, url: el.href.split("?")[0], occurredAt: Date.now() });
      }
    });
    saveChats(out);
    return out.length;
  }

  // Perplexity — sidebar / library thread links (history + open only).
  function scrapePerplexity() {
    const out = [];
    document
      .querySelectorAll('a[href*="/search/"], a[href^="/search/"]')
      .forEach((el) => {
        const title = clean(el.innerText || el.textContent || el.getAttribute("aria-label"));
        const href = el.href;
        if (title.length > 3 && href.includes("/search/")) {
          out.push({ title, url: href.split("?")[0].split("#")[0], occurredAt: Date.now() });
        }
      });
    saveChats(out);
    return out.length;
  }

  function runScrape() {
    if (SITE === "claude") return scrapeClaude();
    if (SITE === "gemini") return scrapeGemini();
    if (SITE === "perplexity") return scrapePerplexity();
  }

  // Initial scrape + observe DOM changes so list stays fresh.
  function startAutoScrape() {
    runScrape();
    // Retry a few times for late-loading sidebars / SPA hydration.
    [1500, 4000, 8000].forEach((t) => setTimeout(runScrape, t));

    if (!window.__aiNavObserver) {
      let debounce = null;
      window.__aiNavObserver = new MutationObserver(() => {
        clearTimeout(debounce);
        debounce = setTimeout(runScrape, 1200);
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

  function getTranscript() {
    let turns = [];
    if (SITE === "claude") turns = getTranscriptClaude();
    else if (SITE === "gemini") turns = getTranscriptGemini();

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
    if (SITE === "claude") {
      return document.querySelector(
        'div.ProseMirror[contenteditable="true"], div[contenteditable="true"][role="textbox"]'
      );
    }
    if (SITE === "gemini") {
      return document.querySelector(
        '.ql-editor[contenteditable="true"], rich-textarea div[contenteditable="true"]'
      );
    }
    if (SITE === "perplexity") {
      return document.querySelector(
        'textarea, div[contenteditable="true"][role="textbox"]'
      );
    }
    return null;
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
    // contenteditable — clear then insert via execCommand for framework events.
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

  // On-load: if a Distill prompt is pending for this platform, inject it.
  function checkPendingDistill() {
    chrome.storage.local.get("pending_distill", (data) => {
      const pending = data.pending_distill;
      if (!pending || pending.platform !== SITE) return;
      // Ignore stale entries (> 60s old).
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

  // ───────────────────────────────────────────────────────────────────────────
  // MESSAGE ROUTER
  // ───────────────────────────────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    switch (msg && msg.type) {
      case "AI_NAV_PING":
        sendResponse({ ok: true, site: SITE });
        return false;

      case "GET_TRANSCRIPT":
        if (!DISTILL_CAPABLE.includes(SITE)) {
          sendResponse({ ok: false, error: `Distill is not supported on ${SITE} yet.` });
          return false;
        }
        sendResponse(getTranscript());
        return false;

      case "DISTILL_INJECT":
        injectPrompt(msg.prompt).then((res) => sendResponse(res));
        return true; // async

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

  // Refresh button -> background dispatches this event in our world.
  window.addEventListener("AI_NAV_SCRAPE", () => runScrape());

  // ───────────────────────────────────────────────────────────────────────────
  // BOOT
  // ───────────────────────────────────────────────────────────────────────────

  startAutoScrape();
  checkPendingDistill();
})();
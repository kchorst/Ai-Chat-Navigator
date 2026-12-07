const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("content.js", "utf8");

function contentFixture({ host, links = [], fetchImpl, initial = {} }) {
  let listener;
  let autoScrape;
  const writes = [];
  const storage = { ...initial };
  const document = {
    body: {},
    querySelector() { return null; },
    querySelectorAll(selector) {
      if (host === "claude.ai" && selector === 'a[href*="/chat/"]') return links;
      if (host === "gemini.google.com" && selector === 'a[href*="/app/"]') return links;
      if (host === "www.perplexity.ai" && selector === 'a[href*="/search/"]') return links;
      if (host === "chatgpt.com" && selector === 'a[href*="/c/"]') return links;
      return [];
    }
  };
  vm.runInNewContext(source, {
    URL, Date, console, document, fetch: fetchImpl,
    location: { href: `https://${host}/` },
    window: { location: { hostname: host }, addEventListener(type, fn) { if (type === "AI_NAV_SCRAPE") autoScrape = fn; } },
    MutationObserver: class { observe() {} },
    chrome: {
      storage: { local: {
        get: (key, callback) => {
          const value = { [key]: storage[key] };
          if (callback) callback(value);
          return Promise.resolve(value);
        },
        set: async value => { Object.assign(storage, value); writes.push(value); },
        remove() {}
      } },
      runtime: { onMessage: { addListener(fn) { listener = fn; } } }
    },
    setTimeout() {}, setInterval() {}, clearInterval() {}
  });
  return {
    writes,
    scrape() { return new Promise(resolve => listener({ type: "SCRAPE_NOW" }, {}, resolve)); },
    autoScrape() { autoScrape(); }
  };
}

function link(href, { text = "", aria = "", title = "" } = {}) {
  return {
    href, innerText: text, textContent: text,
    querySelector(selector) {
      return selector === ".conversation-title" && title ? { innerText: title, textContent: title } : null;
    },
    getAttribute(name) { return name === "aria-label" ? aria : ""; }
  };
}

test("Claude combines all organizations and newer sidebar chats without inventing timestamps", async () => {
  const link = { href: "https://claude.ai/chat/cccccccc-cccc-cccc-cccc-cccccccccccc", innerText: "Sidebar chat" };
  const responses = {
    "/api/organizations": [{ uuid: "one" }, { uuid: "two" }],
    "/api/organizations/one/chat_conversations": [{ uuid: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", name: "Old", updated_at: "2026-01-01T00:00:00Z" }],
    "/api/organizations/two/chat_conversations": [{ uuid: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", name: "New", updated_at: "2026-12-01T00:00:00Z" }]
  };
  const f = contentFixture({
    host: "claude.ai", links: [link],
    fetchImpl: async path => ({ ok: true, json: async () => responses[path] })
  });
  const result = await f.scrape();
  assert.equal(result.ok, true);
  assert.equal(result.count, 3);
  const chats = f.writes.at(-1).chats_claude.chats;
  assert.equal(chats.length, 3);
  assert.equal(chats.find(chat => chat.title === "Sidebar chat").occurredAt, null);
  assert.ok(chats.find(chat => chat.title === "New").occurredAt > chats.find(chat => chat.title === "Old").occurredAt);
});

test("Claude throttles automatic API requests but manual refresh retries", async () => {
  let requests = 0;
  const f = contentFixture({
    host: "claude.ai",
    fetchImpl: async path => {
      requests++;
      return { ok: true, json: async () => path === "/api/organizations"
        ? [{ uuid: "one" }] : [{ uuid: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", name: "Chat" }] };
    }
  });
  await f.scrape();
  assert.equal(requests, 2);
  f.autoScrape();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 2);
  await f.scrape();
  assert.equal(requests, 4);
});

test("Claude keeps cached chats and warns when an organization fails", async () => {
  const old = { title: "Previous", url: "https://claude.ai/chat/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb" };
  const f = contentFixture({
    host: "claude.ai", initial: { chats_claude: { chats: [old] } },
    fetchImpl: async path => path === "/api/organizations"
      ? { ok: true, json: async () => [{ uuid: "one" }, { uuid: "two" }] }
      : path.includes("/one/")
        ? { ok: true, json: async () => [{ uuid: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", name: "Current" }] }
        : { ok: false, status: 500 }
  });
  const result = await f.scrape();
  assert.match(result.warning, /incomplete/);
  assert.deepEqual(Array.from(f.writes.at(-1).chats_claude.chats, chat => chat.title), ["Current", "Previous"]);
});

test("an empty refresh reports failure without overwriting the existing cache", async () => {
  const f = contentFixture({ host: "chatgpt.com" });
  const result = await f.scrape();
  assert.equal(result.ok, false);
  assert.match(result.error, /existing cache was kept/);
  assert.equal(f.writes.length, 0);
});

test("Gemini extracts short sidebar titles and ignores links to other origins", async () => {
  const f = contentFixture({
    host: "gemini.google.com",
    links: [
      link("https://gemini.google.com/app/123?x=1", { text: "Menu", title: "Hi" }),
      link("https://example.com/app/456", { title: "Other site" })
    ]
  });
  const result = await f.scrape();
  assert.equal(result.count, 1);
  const chats = f.writes.at(-1).chats_gemini.chats;
  assert.equal(chats[0].title, "Hi");
  assert.equal(chats[0].url, "https://gemini.google.com/app/123");
});

test("Perplexity indexes labelled thread links, not unrelated links", async () => {
  const f = contentFixture({
    host: "www.perplexity.ai",
    links: [
      link("https://www.perplexity.ai/search/thread-1", { aria: "AI" }),
      link("https://example.com/search/thread-2", { text: "Wrong site" })
    ]
  });
  const result = await f.scrape();
  assert.equal(result.count, 1);
  assert.equal(f.writes.at(-1).chats_perplexity.chats[0].title, "AI");
});

test("virtualized history is merged with previously cached chats", async () => {
  const links = [link("https://gemini.google.com/app/new", { title: "New" })];
  const f = contentFixture({
    host: "gemini.google.com", links,
    initial: { chats_gemini: { chats: [{ title: "Older", url: "https://gemini.google.com/app/old", occurredAt: null }] } }
  });
  const result = await f.scrape();
  assert.equal(result.count, 1);
  const chats = f.writes.at(-1).chats_gemini.chats;
  assert.deepEqual(Array.from(chats, chat => chat.title), ["New", "Older"]);
});

test("ChatGPT retrieves paginated session history and combines sidebar links", async () => {
  const requests = [];
  const firstPage = Array.from({ length: 100 }, (_, id) => ({
    id: `chat-${id}`, title: `Chat ${id}`, update_time: 1760000000 + id
  }));
  const fetchImpl = async (path, options) => {
    requests.push({ path, options });
    if (path === "/api/auth/session") return { ok: true, json: async () => ({ accessToken: "test-token" }) };
    const items = path.includes("offset=0") ? firstPage : [{ id: "last", title: "Last chat", update_time: 1760000100 }];
    return { ok: true, json: async () => ({ total: 101, items }) };
  };
  const f = contentFixture({
    host: "chatgpt.com",
    links: [link("https://chatgpt.com/c/sidebar", { text: "Visible chat" })],
    fetchImpl
  });
  const result = await f.scrape();
  assert.equal(result.count, 102);
  assert.equal(requests.length, 3);
  assert.equal(requests[1].options.headers.authorization, "Bearer test-token");
  const chats = f.writes.at(-1).chats_chatgpt.chats;
  assert.equal(chats.find(chat => chat.title === "Last chat").occurredAt, 1760000100000);
  assert.ok(chats.some(chat => chat.title === "Visible chat"));
  assert.doesNotMatch(JSON.stringify(f.writes), /test-token/);
});

test("ChatGPT falls back to visible history when the API is unavailable", async () => {
  const f = contentFixture({
    host: "chatgpt.com",
    links: [link("https://chatgpt.com/c/example", { text: "Visible" })],
    fetchImpl: async () => ({ ok: false, status: 401 })
  });
  const result = await f.scrape();
  assert.equal(result.count, 1);
  assert.match(result.warning, /History API unavailable/);
  assert.equal(f.writes.at(-1).chats_chatgpt.chats[0].title, "Visible");
});

test("background forwards refresh and deletion to the content script", async () => {
  let handler;
  const sent = [];
  const chrome = {
    action: { onClicked: { addListener() {} } },
    runtime: { onMessage: { addListener(fn) { handler = fn; } }, lastError: null },
    tabs: { sendMessage(id, message, callback) {
      sent.push(message.type);
      callback(message.type === "AI_NAV_PING" ? { ok: true } : { ok: true, count: 2 });
    } },
    scripting: { executeScript() { throw new Error("Unexpected injection"); } }
  };
  vm.runInNewContext(fs.readFileSync("background.js", "utf8"), { chrome });
  const send = type => new Promise(resolve => handler({ type, tabId: 7, chat: { url: "x" } }, {}, resolve));
  assert.equal((await send("SCRAPE_TAB")).count, 2);
  assert.equal((await send("DELETE_CHAT")).ok, true);
  assert.deepEqual(sent, ["AI_NAV_PING", "SCRAPE_NOW", "AI_NAV_PING", "DELETE_CHAT"]);
});

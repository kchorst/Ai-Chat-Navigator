const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("panel.js", "utf8");
const tick = () => new Promise(resolve => setImmediate(resolve));

async function fixture() {
  const events = {};
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) {
      elements.set(id, {
        disabled: false, hidden: false, style: {}, dataset: {},
        classList: { add() {}, remove() {}, toggle() {} },
        addEventListener(type, handler) { events[`${id}:${type}`] = handler; },
        querySelectorAll() { return []; }, setAttribute() {}
      });
    }
    return elements.get(id);
  }
  const listeners = {};
  const event = name => ({ addListener(handler) { listeners[name] = handler; }, removeListener() {} });
  let activeTab = { id: 1, active: true, url: "https://claude.ai/chat/1" };
  let deferActive = false;
  let finishQuery;
  const chrome = {
    tabs: {
      query: async query => {
        if (query.active && deferActive) return new Promise(resolve => { finishQuery = resolve; });
        return [activeTab];
      },
      onActivated: event("activated"), onUpdated: event("updated")
    },
    windows: { WINDOW_ID_NONE: -1, onFocusChanged: event("focus") },
    storage: {
      local: { get: (_, callback) => callback({}), remove() {} },
      onChanged: event("storage")
    },
    runtime: { sendMessage: async () => ({ ok: true, count: 1 }) }
  };
  const context = vm.createContext({
    URL, console, chrome, document: {
      getElementById: element, querySelectorAll: () => []
    },
    setInterval() {}, setTimeout() {}, clearTimeout() {}
  });
  vm.runInContext(source, context);
  await tick();
  return {
    context,
    chrome,
    element,
    setActive(url) { activeTab = { id: 2, active: true, url }; },
    activated() { listeners.activated({ tabId: activeTab.id }); },
    focus(id = 1) { listeners.focus(id); },
    updated(url) { activeTab.url = url; listeners.updated(activeTab.id, { url }, activeTab); },
    choose(site) { events["site-row:click"]({ target: { closest: () => ({ dataset: { site } }) } }); },
    defer() { deferActive = true; },
    resolve(tab) { deferActive = false; finishQuery([tab]); },
    filter() { return vm.runInContext("filterSite", context); }
  };
}

test("the filter follows the focused AI window and ignores non-AI tabs", async () => {
  const f = await fixture();
  assert.equal(f.filter(), "claude");
  f.setActive("https://gemini.google.com/app/123");
  f.focus(2);
  await tick();
  assert.equal(f.filter(), "gemini");
  f.choose("all");
  f.setActive("https://example.com/");
  f.activated();
  await tick();
  assert.equal(f.filter(), "all");
  f.updated("https://chatgpt.com/c/123");
  await tick();
  assert.equal(f.filter(), "chatgpt");
});

test("manual choice wins over an earlier in-flight focus query", async () => {
  const f = await fixture();
  f.defer();
  f.activated();
  f.choose("all");
  f.resolve({ id: 2, url: "https://gemini.google.com/app/123" });
  await tick();
  assert.equal(f.filter(), "all");
});

test("switching platforms clears the single-chat distill target", async () => {
  const f = await fixture();
  vm.runInContext('selectedChat = { site: "claude", title: "Test", url: "https://claude.ai/chat/1" }', f.context);
  f.setActive("https://gemini.google.com/app/123");
  f.activated();
  await tick();
  assert.equal(vm.runInContext("selectedChat", f.context), null);
});

test("tab-load listeners and timeout are cleared as soon as the tab is ready", async () => {
  const f = await fixture();
  let cleared = false;
  let removed = false;
  f.context.setTimeout = () => 42;
  f.context.clearTimeout = id => { cleared = id === 42; };
  f.chrome.tabs.onUpdated.removeListener = () => { removed = true; };
  f.chrome.tabs.get = (id, callback) => callback({ id, status: "complete" });
  assert.equal(await vm.runInContext("waitTabComplete(1)", f.context), true);
  assert.equal(cleared, true);
  assert.equal(removed, true);
});

test("Quick Distill retains its target when the selected site changes during loading", async () => {
  const f = await fixture();
  let finishLoad;
  f.context.loadChat = () => new Promise(resolve => { finishLoad = resolve; });
  vm.runInContext('ensureChatTab = loadChat; selectedChat = { site: "claude", title: "Original", url: "https://claude.ai/chat/1" }', f.context);
  let pending;
  f.chrome.storage.local.set = async value => { pending = value.pending_distill; };
  f.chrome.tabs.create = async () => ({ id: 8 });
  f.chrome.runtime.sendMessage = async () => ({ ok: true, transcript: "Human: hello", turnCount: 1 });
  const running = vm.runInContext("distill()", f.context);
  f.choose("gemini");
  finishLoad(7);
  await running;
  assert.equal(pending.platform, "claude");
  assert.match(pending.prompt, /Human: hello/);
  assert.match(f.element("distill-status").textContent, /waiting for injection/);
});

test("Quick Distill reports a failed tab load and leaves the loading state", async () => {
  const f = await fixture();
  f.context.failLoad = async () => { throw new Error("Chat load timed out."); };
  vm.runInContext('ensureChatTab = failLoad; selectedChat = { site: "claude", title: "Test", url: "https://claude.ai/chat/1" }', f.context);
  await vm.runInContext("distill()", f.context);
  assert.equal(vm.runInContext("distillState", f.context), "failed");
  assert.match(f.element("distill-status").textContent, /Chat load timed out/);
});

test("Deep Dive becomes available again after inserting its prompt", async () => {
  const f = await fixture();
  f.chrome.tabs.sendMessage = (id, message, callback) => callback({ ok: true });
  vm.runInContext('distillTabId = 8; distillState = "injected"', f.context);
  await vm.runInContext("deepDive()", f.context);
  assert.equal(vm.runInContext("distillState", f.context), "injected");
  assert.equal(f.element("deepdive-btn").disabled, false);
  assert.match(f.element("distill-status").textContent, /press Enter/);
});

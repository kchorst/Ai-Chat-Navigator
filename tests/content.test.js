const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("content.js", "utf8");

function fixture({ pinned = false, pinKnown = true, identifiable = true, duplicate = false, detach = true } = {}) {
  let menuOpen = false;
  let dialogOpen = false;
  let confirmed = 0;
  let deleteClicked = 0;
  let listener;
  const element = (text, click = () => {}) => ({
    innerText: text, textContent: text, isConnected: true,
    getAttribute: () => null, getClientRects: () => [1], click
  });
  const row = element("My chat");
  const link = element("My chat");
  link.href = "https://chatgpt.com/c/abc";
  link.closest = () => row;
  const menuButton = element("More", () => { menuOpen = true; });
  row.querySelectorAll = () => [menuButton];
  const pin = element(pinned ? "Unpin chat" : "Pin chat");
  const del = element("Delete", () => { deleteClicked++; dialogOpen = true; });
  const menu = element("");
  menu.querySelectorAll = () => pinKnown ? [pin, del] : [del];
  const confirm = element("Delete", () => { confirmed++; if (detach) row.isConnected = false; });
  const dialog = element(identifiable ? "Delete My chat?" : "Delete this chat?");
  dialog.querySelectorAll = () => [confirm];
  const document = {
    body: {},
    querySelector: () => null,
    querySelectorAll(selector) {
      if (selector === "a[href]") return duplicate ? [link, link] : [link];
      if (selector === '[role="menu"], [role="dialog"]') return [];
      if (selector === '[role="menu"]') return menuOpen ? [menu] : [];
      if (selector === '[role="dialog"], dialog') return dialogOpen ? [dialog] : [];
      return [];
    }
  };
  class Clock extends Date { static now() { return Date.now() * 4000; } }
  vm.runInNewContext(source, {
    URL, Date: Clock, console, document, location: { href: "https://chatgpt.com/" },
    window: { location: { hostname: "chatgpt.com" }, addEventListener() {} },
    MutationObserver: class { observe() {} },
    chrome: {
      storage: { local: { get: (_, callback) => callback({}), set() {}, remove() {} } },
      runtime: { onMessage: { addListener(fn) { listener = fn; } } }
    },
    setTimeout() {},
    setInterval(fn) { return setInterval(fn, 1); },
    clearInterval
  });
  return {
    run(includePinned = false) {
      return new Promise(resolve => listener({
        type: "DELETE_CHAT", chat: { title: "My chat", url: link.href }, includePinned
      }, {}, resolve));
    },
    get confirmed() { return confirmed; },
    get deleteClicked() { return deleteClicked; }
  };
}

test("deletion requires an unambiguous exact chat row", async () => {
  const f = fixture({ duplicate: true });
  const result = await f.run();
  assert.equal(result.ok, false);
  assert.match(result.error, /ambiguous/);
  assert.equal(f.deleteClicked, 0);
});

test("pinned chats are protected unless explicitly included", async () => {
  const f = fixture({ pinned: true });
  const result = await f.run();
  assert.equal(result.ok, false);
  assert.match(result.error, /Pinned/);
  assert.equal(f.deleteClicked, 0);
  const allowed = fixture({ pinned: true });
  assert.equal((await allowed.run(true)).ok, true);
  assert.equal(allowed.confirmed, 1);
});

test("unknown pinned state prevents deletion even when pinned chats are included", async () => {
  const f = fixture({ pinKnown: false });
  const result = await f.run(true);
  assert.equal(result.ok, false);
  assert.match(result.error, /Pinned state could not be verified/);
  assert.equal(f.deleteClicked, 0);
});

test("confirmation must identify the chat before it is clicked", async () => {
  const f = fixture({ identifiable: false });
  const result = await f.run();
  assert.equal(result.ok, false);
  assert.match(result.error, /did not identify/);
  assert.equal(f.confirmed, 0);
});

test("a verified deletion confirms once and waits for row removal", async () => {
  const f = fixture();
  const result = await f.run();
  assert.equal(result.ok, true);
  assert.equal(f.confirmed, 1);
});

test("a row that remains attached is reported as unverified", async () => {
  const f = fixture({ detach: false });
  const result = await f.run();
  assert.equal(result.ok, false);
  assert.match(result.error, /could not be verified/);
  assert.equal(f.confirmed, 1);
});

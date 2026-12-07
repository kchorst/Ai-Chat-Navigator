const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("report.js", "utf8");

test("printable reports transfer session data to the tab and survive reload", async () => {
  const key = "report_example";
  const entries = [{ title: "Chat", site: "Claude", url: "https://claude.ai/chat/1" }];
  const shared = { [key]: entries };
  const tabStorage = {};
  const removed = [];
  function load() {
    const elements = new Map();
    const element = id => {
      if (!elements.has(id)) elements.set(id, {
        addEventListener() {}, append() {}, textContent: "", className: ""
      });
      return elements.get(id);
    };
    const context = vm.createContext({
      URL, Date, console, location: { href: "chrome-extension://test/report.html?id=example" },
      sessionStorage: {
        getItem: name => tabStorage[name] || null,
        setItem: (name, value) => { tabStorage[name] = value; }
      },
      chrome: { storage: { session: {
        get: async name => ({ [name]: shared[name] }),
        remove: async name => { removed.push(name); delete shared[name]; }
      } } },
      document: { getElementById: element, createElement: () => ({ append() {}, textContent: "" }) }
    });
    vm.runInContext(source, context);
    return new Promise(resolve => setImmediate(() => resolve(element("status").textContent)));
  }
  assert.equal(await load(), "1 chats");
  assert.deepEqual(removed, [key]);
  assert.equal(shared[key], undefined);
  assert.equal(await load(), "1 chats");
  assert.deepEqual(removed, [key]);
});

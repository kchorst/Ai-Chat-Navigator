// background.js — v8
chrome.action.onClicked.addListener(tab => {
  chrome.sidePanel.open({ windowId: tab.windowId });
});

function ensureContentScript(tabId, callback) {
  chrome.tabs.sendMessage(tabId, { type: "AI_NAV_PING" }, resp => {
    const pingError = chrome.runtime.lastError;
    if (resp?.ok) {
      callback(true);
      return;
    }
    chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"]
    }, () => callback(!chrome.runtime.lastError));
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "OPEN_CHAT") {
    const { url, preferTabId } = msg;
    if (preferTabId) {
      chrome.tabs.update(preferTabId, { url, active: true }, () => {
        chrome.windows.getCurrent(w => chrome.windows.update(w.id, { focused: true }));
      });
    } else {
      chrome.tabs.create({ url, active: true });
    }
    sendResponse({ ok: true });
    return false;
  }
  if (msg.type === "SCRAPE_TAB") {
    ensureContentScript(msg.tabId, ok => {
      if (!ok) {
        sendResponse({ ok: false, error: chrome.runtime.lastError?.message || "Could not inject content script" });
        return;
      }
      chrome.tabs.sendMessage(msg.tabId, { type: "SCRAPE_NOW" }, resp => {
        sendResponse(resp || { ok: false, error: chrome.runtime.lastError?.message || "Reload the site tab after updating the extension." });
      });
    });
    return true;
  }
  if (msg.type === "GET_TRANSCRIPT") {
    ensureContentScript(msg.tabId, ok => {
      if (!ok) {
        sendResponse({ ok: false, error: "Could not reach content script" });
        return;
      }
      chrome.tabs.sendMessage(msg.tabId, { type: "GET_TRANSCRIPT" }, resp => {
        sendResponse(resp || { ok: false, error: chrome.runtime.lastError?.message || "No response" });
      });
    });
    return true;
  }
  if (msg.type === "DELETE_CHAT") {
    ensureContentScript(msg.tabId, ok => {
      if (!ok) {
        sendResponse({ ok: false, error: "Could not reach content script" });
        return;
      }
      chrome.tabs.sendMessage(msg.tabId, {
        type: "DELETE_CHAT", chat: msg.chat, includePinned: msg.includePinned
      }, resp => {
        sendResponse(resp || { ok: false, error: chrome.runtime.lastError?.message || "No response" });
      });
    });
    return true;
  }
  if (msg.type === "DISTILL_INJECT") {
    ensureContentScript(msg.tabId, ok => {
      if (!ok) {
        sendResponse({ ok: false, reason: "Could not reach content script" });
        return;
      }
      chrome.tabs.sendMessage(msg.tabId, { type: "DISTILL_INJECT", prompt: msg.prompt }, resp => {
        sendResponse(resp || { ok: false, reason: chrome.runtime.lastError?.message || "No response" });
      });
    });
    return true;
  }
  if (msg.type === "DIAGNOSTIC_TAB") {
    ensureContentScript(msg.tabId, ok => {
      if (!ok) {
        sendResponse({ error: chrome.runtime.lastError?.message || "Could not inject content script" });
        return;
      }
      chrome.tabs.sendMessage(msg.tabId, { type: "GET_DIAGNOSTIC" }, resp => {
        sendResponse(resp || { error: chrome.runtime.lastError?.message || "No diagnostic response" });
      });
    });
    return true;
  }
});

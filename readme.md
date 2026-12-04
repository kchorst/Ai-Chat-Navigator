# AI Chat Navigator
Problem: Multi-platform AI research fragments across tabs without a unified local history or clean distillation path.

Architecture: Manifest V3 Chrome side-panel extension with local merge-on-save caching, new-tab prompt prefill, and two-tier chat distillation.

Metric: Zero cloud lock-in or manual copy-pasting across Claude, Gemini, and Perplexity sessions.

## ⚖️ License: Non-Commercial Use Only

This repository contains source-available code and utilities strictly governed by the **PolyForm Noncommercial License 1.0.0**.

* **Allowed:** Free for personal experimentation, individual learning, testing, and academic research.
* **Prohibited:** Commercial use, corporate deployment, resale, or monetization of this software in a business environment is strictly forbidden.

For the full binding legal text, please see the accompanying [LICENSE.md](LICENSE.md) file.

---

**AI Chat Navigator** is a Chrome extension that gives you a unified, persistent side panel for **Claude**, **Gemini**, and **Perplexity**.

It solves the fragmentation problem: your conversations live across multiple AI platforms with no shared history, no unified search, and no consistent way to extract or reuse content.

This extension provides a single interface where you can:

* **List** all chats across platforms
* **Search** your history
* **Open** any conversation instantly
* **Extract** clean transcripts (Claude + Gemini)
* **Inject** prompts for Distill / Deep Dive workflows
* **Diagnose** composer/transcript availability

Everything runs locally in your browser. No servers, no external APIs.

---

## Features

### Cross‑Platform Chat Index

* Auto‑scrapes chat lists from Claude, Gemini, Perplexity
* De‑duplicates entries
* Stores results in `chrome.storage.local`
* Auto‑refreshes via DOM observers

### Unified Navigation

* Click any chat to open it
* Reuses existing tabs when possible
* Creates a new tab otherwise

### Transcript Extraction (Claude + Gemini)

* Reads all message turns in DOM order
* Normalizes whitespace
* Outputs clean `Human:` / `Assistant:` format

### Prompt Injection

* Locates the active composer
* Inserts text using native setters or `execCommand("insertText")`
* Supports delayed injection via `pending_distill`

### Diagnostics

* Platform detection
* Composer presence
* Transcript turn count
* Current URL

---

## How to Use It

### 1. Open the Side Panel

Click the **AI Chat Navigator** toolbar icon.

A persistent side panel opens for the current window.

### 2. Load Chat Histories

Visit any supported platform:

* Claude
* Gemini
* Perplexity

The extension automatically:

* Scrapes the chat list
* De‑duplicates entries
* Stores them under `chats_<site>`
* Refreshes when the DOM changes

You can also trigger a manual refresh from the panel.

### 3. Navigate to Any Chat

Click a chat entry:

* If the chat is already open, the extension switches to that tab
* Otherwise, it opens a new tab at the correct URL

### 4. Extract a Transcript (Claude + Gemini)

Open a chat → click **Transcript** in the panel.

The extension returns:

* `ok`
* `transcript`
* `turnCount`

If the platform doesn’t support transcript extraction, the panel reports it.

### 5. Inject a Prompt (Distill / Deep Dive)

Enter a prompt in the panel → click **Inject**.

The extension:

* Locates the composer
* Inserts the text
* Triggers the platform’s input events

If the composer isn’t ready yet, the extension stores a `pending_distill` entry and injects automatically once the page loads.

### 6. Run Diagnostics

Click **Diagnostics** to verify:

* Platform detection
* Composer availability
* Transcript turn count
* Current URL

Useful when a platform UI update breaks selectors.

---

## Troubleshooting

### Chat list is empty

* The platform may not have loaded its sidebar yet
* Wait a few seconds; the DOM observer will re‑scrape
* Try clicking the panel’s refresh button
* Ensure you’re logged in on the platform

### Transcript extraction fails

* Only **Claude** and **Gemini** support transcripts
* The platform may have changed its DOM selectors
* The chat may not have fully loaded
* Try scrolling to load older messages

### Prompt injection doesn’t work

* The composer may not be visible yet
* The platform may have switched to a new editor component
* Try clicking inside the composer once
* Reload the page to trigger `pending_distill` injection

### Diagnostics show `composerFound: false`

* The composer is not present on the page
* You may be on a non‑chat page
* The platform UI may have changed

### Perplexity transcript missing

* Perplexity does not support transcript extraction in this version

---

## Known Limitations

* **Perplexity transcript extraction is not supported**
* **Search UI is panel‑side only** (no global fuzzy search yet)
* **Platform UI changes may break selectors**
* **Claude API scraping may fail if the user has multiple orgs**
* **Distill injection expires after 60 seconds** to avoid stale prompts
* **No multi‑window shared state** beyond Chrome’s storage sync

---

## Architecture Overview

### `background.js`

* Opens the side panel
* Ensures content script presence (`AI_NAV_PING`)
* Injects scripts when needed
* Routes:
* `OPEN_CHAT`
* `SCRAPE_TAB`
* `GET_TRANSCRIPT`
* `DISTILL_INJECT`
* `DIAGNOSTIC_TAB`



### `content.js`

Runs on Claude, Gemini, and Perplexity:

* Auto‑scrapes chat lists
* Extracts transcripts
* Injects prompts
* Observes DOM for updates
* Routes messages back to the panel

### `manifest.json`

* MV3 service worker
* Side panel integration
* Host permissions for all supported platforms
* Content script injected at `document_idle`

---

## Installation (Developer Mode)

1. Clone or download the repository
2. Open **chrome://extensions**
3. Enable **Developer mode**
4. Click **Load unpacked**
5. Select the project folder

---

## License

Licensed under the **PolyForm Noncommercial License 1.0.0**. For more information, please see the accompanying [LICENSE.md](LICENSE.md) file.

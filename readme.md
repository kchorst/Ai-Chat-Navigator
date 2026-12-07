# AI Chat Navigator

Manifest V3 Chrome side panel for finding conversations, preparing distillation prompts,
exporting an index, and cautiously managing chat history. Version 15.0.0 is a **preview**.
History display has been checked by the user; authenticated
transcript, prompt injection, Copilot, and deletion flows still need verification.

## Platform coverage

The existing Claude, Gemini and Perplexity indexers are retained. ChatGPT has a new
session-backed history indexer, sidebar fallback and transcript reader. Copilot has an experimental link-based
adapter; its history may not appear, especially when
the site uses virtualized lists, buttons instead of links, or closed Shadow DOM.
Copilot's history, transcript and deletion are not verified. The current Copilot
adapter does not implement button-only history navigation or transcript extraction.

The existing transcript readers support Claude, Gemini and Perplexity; ChatGPT is
new and unverified. Quick Distill opens the selected conversation, reads the visible
transcript, and prepares a prompt in a new tab; the user must send it. Deep Dive
injects a follow-up prompt. Selectors can break when a provider changes its site.

## Installation

1. Download or clone this repository.
2. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**.
3. Select the repository folder, open the side panel, and visit a supported service
   while signed in. Reload the extension after updating its files.

Reload each provider tab too and open its history sidebar. The panel refreshes open
sites on launch; use **Refresh** to retry after a sidebar has loaded.
The refresh status reports whether any chats were found; when none are found, the
previous cache is retained rather than mistaken for a successful update.

## Using the panel

Click rows or their checkboxes to select; Shift-click selects a visible range.
**Select visible** respects the current filter and search. Double-click opens a chat;
the most recently clicked chat is the target for Open and Quick Distill.
The **Manage chats** and **Export digest** buttons open or close their options to
leave more room for the conversation list.
The site filter follows the active supported AI tab in the focused browser window.
You can still choose a different site or **All** manually; it stays selected until
you switch to another supported tab or window. Non-AI tabs leave the filter unchanged.

For **Quick Distill**, select a supported chat, then review and send the prepared
prompt in the new tab. After the response completes, **Deep Dive** prepares a
follow-up prompt in that tab; review and send it yourself. Both depend on the
provider's current page and may require the conversation to be fully loaded.

## Deletion

**Review deletion** shows the maximum count, platforms, and sample titles before
confirmation. Pinned chats are protected unless **Include pinned** is checked.
The queue runs one chat at a time, waits 500 ms between successful operations, and
**Stop** stops before the next item once the current one finishes. It pauses on the
first failure and reports what was not completed.

Deletion is intentionally conservative and experimental: the extension requires one
exact matching visible chat link, a uniquely identifiable menu, an explicit pin/unpin
action, and a confirmation dialog containing the exact title. It confirms deletion
only when these checks pass and reports success only after the row detaches. If the
site does not expose those controls, or uses another language or virtualized rows,
deletion may not work. A detached row is not definitive proof of server-side deletion.
Verify results on the provider site. Do not rely on this preview for important chats;
export or back them up first. Actual authenticated deletion has not been tested.

## Digest export

Choose **All cached**, **Filtered**, or **Selected**, then export a fast index to a
printable view, Markdown, or plain text. The printable view can be printed/saved as
PDF or downloaded as a standalone HTML file. The optional **Transcript excerpts**
mode opens supported chats as needed and caches a short extract from the transcript
locally. It is an extract, not an AI-generated summary; unavailable transcripts fall
back to title-only entries. Dates may be scrape times rather than conversation dates.
Printable reports remain available in their tab on reload and are normally discarded
when the tab closes; save or print a report if you want to keep it.

## Privacy and limitations

The extension stores its index and excerpts in `chrome.storage.local` and does not
send them to an extension-owned server or telemetry service. It accesses each
provider's site using the signed-in browser session; the provider's own network
requests and privacy policies still apply. The selected export can contain private
conversation text; protect downloaded files accordingly.
Printable report data is temporarily held in browser session storage and in the
report tab's session storage. Removing the extension removes its locally stored index
and excerpts; exported files remain wherever you saved them.

Lists may be incomplete while history is collapsed or virtualized. Pin verification
and selectors vary by provider. Copilot's specified URL redirected to a sign-in
page during testing, so no signed-in Copilot behavior was verified. No browser
service can be assumed to remain compatible after its UI changes.
For Gemini and Perplexity, visible history is merged with locally cached entries so
scrolling a virtualized list does not discard older chats. Partial Claude or ChatGPT
API results and Copilot history are also merged with cached entries. Entries deleted
on the provider or associated with another account may remain cached until cleared locally.
ChatGPT's session token is used only for same-origin requests and is not stored.

## Release readiness

The manifest is set to 15.0.0. Before considering a stable release, test refresh and navigation with
signed-in accounts, test Quick Distill and Deep Dive on each intended provider, and
exercise deletion only with disposable chats (including pinned protection and Stop).
Check exports for private content and all formats. Verify Copilot separately and
retain its experimental label unless it is confirmed. Exclude local backups and
test fixtures from any distribution package.

## Tests

Run `node --test tests\*.test.js` for
focused simulated deletion guardrails, history refresh, tab cleanup, and panel behavior.
These fixtures are not a substitute for testing on the provider sites with disposable
conversations. The selection and export UI was also exercised with mocked Chrome
APIs; no real conversations were deleted.

## License

Source is available under the [PolyForm Noncommercial License 1.0.0](LICENSE.md).
Commercial use is not permitted under that license.
Provider icons are from [Lobe Icons](https://github.com/lobehub/lobe-icons) under
the MIT license; see [icons/LICENSE-lobe.txt](icons/LICENSE-lobe.txt).

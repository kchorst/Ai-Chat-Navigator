# AI Chat Navigator

You remember a useful conversation—but was it in Claude, Gemini, ChatGPT, or
somewhere else? As histories grow across multiple AI services, finding where you
left off can mean opening several sites and searching each one.

![AI Chat Navigator side panel showing sample conversations](https://kchorst.github.io/media/ai-chat-navigator-v15.png)

## What is it?

AI Chat Navigator (CN) is a Chrome extension that brings an index of your AI
conversations into one browser side panel. Find a conversation, open it on its
original service, and pick up where you left off. The index is stored locally in
your browser; CN does not move your chats between services.

## Who is it for?

CN is for people who use more than one AI chat service and want an easier way to
find, revisit, and organize conversations. It's also for anyone who wants to
clone the source and experiment with a local browser extension.

## What does it do?

- **Find and open chats:** Search cached titles, site names, or URLs; filter by
  service; sort the list; and open a conversation on its original site.
- **Follow your active service — new in v15:** The panel switches its filter when
  you move to a supported AI tab. You can also choose a service or All manually.
- **Select and manage chats — new in v15:** Select individual chats or a range,
  review a deletion queue, and stop it. Bulk deletion is experimental; back up
  important chats and verify the results on the provider site.
- **Export a digest — new in v15:** Export all, filtered, or selected chats as a
  printable HTML view, Markdown, or plain text. Optionally include short
  transcript excerpts where supported.
- **Quick Distill and Deep Dive:** Prepare a summary prompt from a selected
  conversation, then prepare a follow-up prompt for deeper analysis. You review
  and send the prompts yourself.
- **Keep the panel compact — new in v15:** Provider icons identify services,
  while management and export options stay tucked away until needed.

## Supported services

| Service | History | Transcript for distillation and excerpts |
| --- | --- | --- |
| Claude | Supported | Supported |
| Gemini | Supported | Supported |
| Perplexity | Supported | Supported |
| ChatGPT | New in v15 | New in v15; needs further signed-in testing |
| Microsoft Copilot | New in v15; experimental | Not supported |

Version 15.0.0 is a **preview**. Histories can be incomplete, especially when a
sidebar is closed or a provider loads only part of its list. Copilot uses an
experimental link-based history adapter and may not work with button-only or
closed Shadow DOM histories. Copilot's signed-in behavior has not been
independently verified. Transcript extraction, prompt injection, and bulk
deletion still need further signed-in testing. Provider changes can break these
features; see [Privacy and limitations](#privacy-and-limitations) below.

## Installation

1. Download or clone this repository:

   ```sh
   git clone https://github.com/kchorst/Ai-Chat-Navigator.git
   ```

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
page during independent testing, so its signed-in behavior was not verified there. No browser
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

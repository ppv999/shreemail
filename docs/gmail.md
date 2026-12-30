# Signing in and Gmail

People sign in with Google, and the same trip links their Gmail. There is no password and no other sign-up. This page explains how that works and how to set it up. The trial inbox never uses linked mail. AI does when the person asks for it: see [AI](ai.md). Assistants do in inboxes opened for them: see [Assistants](assistants.md#real-gmail).

## What is kept where

| Place | What |
| --- | --- |
| Database, `people` | One row for each person: Google's ID, address, name, whether Google itself runs that address, and when they joined |
| Database, `sessions` | One row for each browser that is signed in: only a hash of its cookie, and when it ends |
| Database, `visits` | When each visit began, when it was last active, and the seconds spent |
| Database, `gmail_accounts` and `gmail_more` | One row for each linked mailbox, the first one and the others: address, access level, and Google's long-lived key sealed with `MAIL_VAULT_KEY` |
| Database, `mail_trays` | The Custom Trays of each linked mailbox: names, rules, order. No mail |
| Database, `gmail_agents` | One row for each mailbox opened for assistants: Google's long-lived key for that, sealed |
| Database, `gmail_requests` | Mail an assistant asks to send, sealed, until the person decides or a day has passed |
| Server memory | The current hour-long key, so several tabs share it |
| Browser memory | The hour-long key, the messages already read and AI's answers. Gone when the tab closes |
| Browser storage, `shreemail.gmail` | The person's ID and `readonly`, `modify` or `none`, so the app opens on the right screen |
| Browser storage, `shreemail.gmail.mailboxes` | Only for somebody with several mailboxes: their addresses and access levels, in the order of the tabs, so these are there at once |
| Browser storage, `shreemail.inbox` | The top of the inbox list (up to 50 rows, headers and preview only) with the owner, the address, the time and where Gmail's history stood. `src/lib/kept.ts` writes it when the page is hidden and removes it at sign-out, unlinking, another person, damage or after seven days. The list shows it at once, then asks Gmail only for what changed |
| Browser storage, `shreemail.trays:<address>` | Custom Trays for that Gmail account (names, rules, order, which are displayed, and whether to show the tray icon). The server has a copy |
| Browser storage, `shreemail.trays-synced:<address>` | The trays as this browser and the server last agreed on them |
| Cookies | `__Host-session` (HttpOnly) proves who is signed in. `__Host-person` only tells the page whose screen to draw. `__Host-google` (HttpOnly) holds the trip to Google, sealed, for ten minutes. Browsers let no other site set a cookie with this prefix. It is left out only where `MCP_PUBLIC_ORIGIN` is an `http://localhost` address, as on your own computer |

Mail travels between the browser and Google only. There are two exceptions. What somebody uses AI for: the message, or the draft and the message it answers. And what assistants read and write in an inbox opened for them. Both pass through this server without being logged, and only mail waiting to be sent is stored, sealed.

## Signing in

1. `GET /api/sign-in` sends the browser to Google and asks for the person (`openid email profile`) and for Gmail in one go. The attempt (state, nonce, PKCE verifier) travels in a sealed, HttpOnly cookie for ten minutes.
2. Google returns the person to `/api/gmail/oauth/callback`. The server exchanges the code, checks who it is (issuer, audience, nonce, end), opens a session and stores the sealed key.
3. Google gives a long-lived key only when it asks for consent. If the person agreed before and no key is stored, the server sends them on a second trip that asks again.

Somebody who leaves the Gmail box empty is signed in all the same. `/gmail` tells them what is missing and offers to link, with full access or read only. That is the same trip, started by `POST /api/gmail {action: "start", access}`, and it has to end in the session that started it.

A session lasts thirty days after the last visit. `POST /api/sign-out` ends it on one browser or on all of them. `DELETE /api/account` deletes the row in `people`. Every table with an owner refers to that row, so theirs go with it in the same step, and nothing can be written there for them afterwards. The counts in `trial_usage` have the ID in their key and are deleted beside it. Then it asks Google to end the access, unless somebody else here has linked the same mailbox. A new table needs the same reference (`person()` in `lib/db/src/schema/people.ts`). `tests/sign-in.mjs` fails when a column called `owner` or `owner_id` has none.

## Linked mailboxes

A person can link up to five mailboxes. The first is in `gmail_accounts`, the others in `gmail_more`, and when the first is unlinked the oldest of the others moves up. A version from before several mailboxes keeps working with the first. The server names a mailbox by a hash (`nameOf`), so no address shows up in a web address or a log. Signing in never adds a mailbox beside one that is linked, and never removes one.

`GET /api/gmail?mailbox=<name>` gives the browser the hour-long key of that mailbox, or of the first one without a name, and lists them all. `renew` replaces a key Gmail refused, and `unlink` deletes the stored key and revokes it at Google. When Google has ended a link, the row keeps the address and loses the key.

Google ends every link to an address when one of them is revoked. So if somebody else here has linked the same address, `unlink` only deletes the person's own key and answers `shared`. Deleting an account and linking another mailbox follow the same rule.

In the app every mailbox has a slot of its own (`src/pages/gmail.tsx`), with its own key, list, drafts and outbox. Slots stay loaded behind the one in front, so changing between them is instant and nothing written in one can go out from another. Once the first has opened, the others load behind it. The top bar has a tab for each. Option or Alt with 1 to 5 changes between them, on a Mac also Control. Browsers on Linux use Alt and a number for their own tabs, so there the tabs are clicked.

Tabs can be dragged into another order, on a touch screen after resting a finger on one (`src/gmail/move-tabs.ts`, loaded once there are several). The order is kept in the browser and ends with signing out. The leftmost mailbox is the one that opens with the app, so its list is the one in `shreemail.inbox`.

A slot belongs to one address. When another tab disconnects it, the page moves on to a mailbox that is left, or keeps what is unsent on the screen and says so.

## Who uses the app

`/admin` lists everybody who has signed in, when they joined, their visits and the time they spent. It opens only for the addresses in `ADMIN_EMAILS`, and only when Google itself answers for that address: a Gmail address, or one of a Google Workspace. Anybody can make a Google account with an address of another provider, so those never count.

The page counts time only while somebody uses it, and stops after two minutes without a key, a click or a scroll. The server never counts more time than has passed. A visit ends after thirty minutes without use.

## Setting up Google

1. In [Google Cloud](https://console.cloud.google.com/), create a project and enable the **Gmail API**.
2. In **Google Auth Platform**, set the audience to **External**, then choose **Publish app**. In testing mode every link ends after seven days.
3. Create a client of type **Web application** with `https://<address>/api/gmail/oauth/callback` as redirect URI. Add one for each address the app answers on, and `http://localhost:<port>/api/gmail/oauth/callback` for your own computer.
4. Set `GMAIL_OAUTH_CLIENT_ID`, `GMAIL_OAUTH_CLIENT_SECRET`, `MAIL_VAULT_KEY` and `MCP_PUBLIC_ORIGIN` (`https://<address>`) on the server. Nobody can sign in while one is missing.
5. Set `ADMIN_EMAILS` to the addresses that may open `/admin`, separated by commas.
6. Only for assistants in Gmail: enable the **Gmail MCP API** too, and create a second client of the same type and redirect URI with **Use this client for an AI-powered agent** ticked. Its details are `GMAIL_MCP_OAUTH_CLIENT_ID` and `GMAIL_MCP_OAUTH_CLIENT_SECRET`. Without them assistants reach Custom Trays and the trial inbox only.

Until Google has verified the app, people see "Google hasn't verified this app" and at most 100 people can ever link. That number cannot be reset.

Keep `MAIL_VAULT_KEY`. With another key every link ends and people have to link again.

## Staying fast and within Gmail's limits

- Reads go out in bundles to one address (`src/gmail/client.ts`). Browsers ask Google's permission before each new address, so this halves the wait for every message.
- Each person has 6,000 units a minute. Guessing ahead stops at 3,500, so what the person asks for always has room. Answers Gmail holds back are asked for again with growing pauses.
- Headers are fetched once. After that `history.list` says what changed, every 30 seconds and when the tab comes back.
- Read marks, stars, archiving and moving to Trash (`users.messages.trash` / `untrash`) show at once and are undone if Gmail refuses. ShreeMail never deletes messages permanently.
- Conversations (`users.threads.get`) load only when a message is open, strictly after its own text, so the list stays one row per message and opening a message is never delayed. Other messages in the thread appear oldest first as folded rows and are read and marked like any other when unfolded.
- Drafts are kept as real Gmail drafts (`users.drafts`), never stored by ShreeMail. A draft with attachments or formatting made in Gmail opens in Gmail instead of our composer so nothing is damaged. Deleting a draft is the only permanent removal, and always asks first.

## Custom Trays

Custom Trays appear as a single row above the Gmail inbox (`Inbox` first, followed by up to 5 displayed trays). No row is rendered until at least one tray is displayed.

**Each email shows in one place.** That is the first displayed tray it fits, from the left, or Inbox when it fits none. The searches do this: a tray's search leaves out the rules of the trays before it (`in:inbox is:starred -is:unread`), and Inbox leaves out those of all displayed trays. The rules left out may take 2,000 characters together. One that no longer fits is skipped, so mail may then show twice, but never nowhere. A message that starts to fit an earlier tray moves there with the next answer from Gmail.

- **Filtered views of INBOX only.** Each tray queries Gmail with `in:inbox` plus its rule. Mail never moves: archiving or moving to Trash removes a message from every tray and Inbox at once, and read/star changes sync across all trays. Once Gmail returns a message for a tray, `from:`, `to:`, `subject:`, `label:`, and `has:attachment` stay matched so Gmail's looser matching (word forms, accents, reordered display names) is preserved; only unread, starred, and leaving the inbox remove it. While Gmail is still answering, preview matching stays strict, and an empty tray says `Nothing in <tray name>.` only after Gmail answers.
- **Allowed rule fields.** Rules only filter on `from:`, `to:`, `subject:`, `label:`, `has:attachment`, `is:unread`, and `is:starred`. Bare words and all other search operators are refused with a plain explanation. Both symbolic (`|`, `&`) and Gmail (`OR`, `AND`, space, `{ }`) styles are accepted, including mixed, as well as Gmail's grouped values (`from:(ana OR ben)`, `from:(ana | ben)`, `from:{ana ben}`, `subject:(contract signed)`, and quoted values inside) for `from:`, `to:`, `subject:`, and `label:` (nesting inside a grouped value is refused). Unbracketed mixed `AND`/`OR` refuses to guess and offers two valid bracketed readings while keeping the typed rule line as typed.
- **Bounded linear-time parser.** `lib/trays` parses into a bounded tree (2,000 characters, 50 terms, 5 levels of nesting) and compiles Gmail queries strictly from the tree with every value escaped inside `in:inbox`.
- **Managed in Settings > Custom Trays.** Up to 20 trays may be saved and up to 5 displayed; includes presets (`VIP`, `Team`, `Unread`, `Starred`, `With attachments`) that become ordinary editable trays, a `Show tray icon` switch, and a point-and-click builder kept in step with the editable rule line. Right-clicking (or pressing `Menu` / `Shift+F10`, or long-pressing on a phone) a tray opens **Edit tray** in Settings. In the editor, `Escape` and phone Back step back to the list of trays rather than leaving Custom Trays, and leaving or closing the window with unsaved changes asks `Discard changes?` with focus on `Keep editing`.
- **Fast and lazy.** Nothing about trays runs before the mail shows. Gmail is searched only when a tray is opened, already-known matching inbox headers show immediately, headers are reused, and in-flight tray searches cancel when the person moves on.
- **The same in every browser.** This browser keeps the trays in `localStorage` under `shreemail.trays:<address>`, so they show at once. The server keeps a copy (`mail_trays`: names, rules, order; no mail). Once a list has settled, `src/gmail/sync-trays.ts` compares the two, and again when the window gets the focus or a tray changes. Changes on both sides since they last agreed (`shreemail.trays-synced:<address>`) are merged tray by tray. A version number stops one side from writing over the other. Unlinking a mailbox deletes the server's copy.
- **Shared rules.** `lib/trays` holds the rules and limits for the browser, the server and [assistants](assistants.md). Everything is read again and cleaned on both sides, so damaged or old values never break the inbox.

## Command menu

`Ctrl K` (`⌘K` on a Mac) opens it (`src/gmail/command-menu.tsx`, loaded when first used). Empty, it lists what can be done with the open or highlighted message, the folders, trays and other mailboxes, and the settings, each with its shortcut. Typing finds commands, drafts, messages and senders. Mail the browser already has shows at once. From three letters on, Gmail is searched when typing stops, drafts and other mail apart, while there is room within the limits above. `?` shows the list of shortcuts.

## Names

Drafts and Sent show whom a message is to by name. A name comes from the message itself, or else from other mail of that address. When there is none, the browser asks Gmail once for the latest message from that address (at most 24 addresses each time a list opens), and otherwise makes a name of the address (`lisa@` is Lisa). The full address shows when the pointer rests on it. A sender without a name keeps the address, because a guess could make a stranger look like somebody known.

## Reading formatted mail and attachments

Anybody can send any HTML. A browser's own parser needs minutes for 20 KB of the wrong kind, so `src/gmail/readable.ts` goes through a message once in linear time and stops after 200,000 letters, 50,000 steps, 200 levels of nesting, or 10,000 pieces. It never puts a sender's HTML on the page (no `dangerouslySetInnerHTML`, no `DOMParser`) and requests nothing.

- `message.ts` reads `text/html` first whenever it contains usable text, and falls back to `text/plain` otherwise.
- `readable.ts` keeps bold, italic, headings, bullet and numbered lists, quoted text, and `http:`, `https:`, `mailto:` and `tel:` links, and collapses three or more line breaks to two in both HTML and plain text. Plain text also turns conservative whole-word `*bold*`, `[words](https://...)` links and `> ` quoted lines into formatted pieces. `reader.tsx` draws them with its own React elements.
- `textOf()` returns plain text without marks, for AI and reply quotes.
- What the sender hid stays hidden only when its own tag ends it. Otherwise the rest of the message would go with it, so that part is read again and shown.
- A link whose words name another site shows the real one behind them (even when inline tags split the words). That covers words that are a site or an address, or hold one starting with `www.` or `https://`. A name inside a sentence ("Sign in at example.com") is left alone: in ordinary mail these are mostly names like "ASP.NET".
- Subjects and names are cut at 2,000 letters, because one endless line in the list keeps a browser busy just as well.
- A long message is drawn in blocks that begin where a line ends, so nobody sees them. One long text in both directions (Hebrew or Arabic with Latin words) takes a browser many seconds, short ones do not.
- Attachments appear under the message with sanitized file names (path separators, control characters and bidi overrides stripped), MIME type and size. Inline images referenced by `cid:` in rendered HTML are skipped unless the message has no other usable HTML text. Nothing is fetched until clicked, when the browser requests `messages/{id}/attachments/{attachmentId}` directly from Google and saves it as a `Blob` download without ever opening it in the page. Because the list's `format=metadata` request does not include MIME parts, a paper clip appears in the list only for messages whose full payload has already been loaded (no extra requests are made).

## Nothing unsent is lost

`src/lib/unsent.ts` knows whether something is half written or on its way. Every reload the app starts itself has to ask it first (`restart`, or `useHeld` as on the account page), because phones close a page without asking.

## Checks

`pnpm --filter @workspace/mail-app run test:navigation` runs the screens and the whole app, and `pnpm --filter @workspace/mail-app run test:unit` checks the client, the tray rule parser, the request sent before the code and the app kept in the browser. The first two talk to `tests/fake-gmail.mjs`, a small mailbox that answers like Gmail. In `artifacts/api-server`, with a development database, `node tests/sign-in.mjs` checks signing in, sessions, the admin page and removal, `node tests/gmail.mjs` checks linking and `node tests/gmail-mcp.mjs` checks assistants in Gmail. Google is played by `tests/google.mjs`.

# Signing in and Gmail

People sign in with Google, and the same trip links their Gmail. There is no password and no other sign-up. This page explains how that works and how to set it up. The trial inbox and assistants never use linked mail. AI does when the person asks for it: see [AI](ai.md).

## What is kept where

| Place | What |
| --- | --- |
| Database, `people` | One row for each person: Google's ID, address, name, whether Google itself runs that address, and when they joined |
| Database, `sessions` | One row for each browser that is signed in: only a hash of its cookie, and when it ends |
| Database, `visits` | When each visit began, when it was last active, and the seconds spent |
| Database, `gmail_accounts` | One row for each linked mailbox: address, access level, and Google's long-lived key sealed with `MAIL_VAULT_KEY` |
| Server memory | The current hour-long key, so several tabs share it |
| Browser memory | The hour-long key, the messages already read and AI's answers. Gone when the tab closes |
| Browser storage, `shreemail.gmail` | The person's ID and `readonly`, `modify` or `none`, so the app opens on the right screen |
| Cookies | `__Host-session` (HttpOnly) proves who is signed in. `__Host-person` only tells the page whose screen to draw. `__Host-google` (HttpOnly) holds the trip to Google, sealed, for ten minutes. Browsers let no other site set a cookie with this prefix. It is left out only where `MCP_PUBLIC_ORIGIN` is an `http://localhost` address, as on your own computer |

Mail travels between the browser and Google only. The one exception is what somebody uses AI for: the message, or the draft and the message it answers. That passes through this server without being stored or logged.

## Signing in

1. `GET /api/sign-in` sends the browser to Google and asks for the person (`openid email profile`) and for Gmail in one go. The attempt (state, nonce, PKCE verifier) travels in a sealed, HttpOnly cookie for ten minutes.
2. Google returns the person to `/api/gmail/oauth/callback`. The server exchanges the code, checks who it is (issuer, audience, nonce, end), opens a session and stores the sealed key.
3. Google gives a long-lived key only when it asks for consent. If the person agreed before and no key is stored, the server sends them on a second trip that asks again.

Somebody who leaves the Gmail box empty is signed in all the same. `/gmail` tells them what is missing and offers to link, with full access or read only. That is the same trip, started by `POST /api/gmail {action: "start", access}`, and it has to end in the session that started it.

A session lasts thirty days after the last visit. `POST /api/sign-out` ends it on one browser or on all of them. `DELETE /api/account` deletes the row in `people`. Every table with an owner refers to that row, so theirs go with it in the same step, and nothing can be written there for them afterwards. The counts in `trial_usage` have the ID in their key and are deleted beside it. Then it asks Google to end the access, unless somebody else here has linked the same mailbox. A new table needs the same reference (`person()` in `lib/db/src/schema/people.ts`). `tests/sign-in.mjs` fails when a column called `owner` or `owner_id` has none.

## Linked mailboxes

`GET /api/gmail` gives the browser its hour-long key. `renew` replaces a key Gmail refused, and `unlink` deletes the stored key and revokes it at Google. When Google has ended a link, the row keeps the address and loses the key.

Google ends every link to an address when one of them is revoked. So if somebody else here has linked the same address, `unlink` only deletes the person's own key and answers `shared`. Deleting an account and linking another mailbox follow the same rule.

A page belongs to one address. When another tab links another one, the first page stops and says so.

## Who uses the app

`/admin` lists everybody who has signed in, when they joined, their visits and the time they spent. It opens only for the addresses in `ADMIN_EMAILS`, and only when Google itself answers for that address: a Gmail address, or one of a Google Workspace. Anybody can make a Google account with an address of another provider, so those never count.

The page counts time only while somebody uses it, and stops after two minutes without a key, a click or a scroll. The server never counts more time than has passed. A visit ends after thirty minutes without use.

## Setting up Google

1. In [Google Cloud](https://console.cloud.google.com/), create a project and enable the **Gmail API**.
2. In **Google Auth Platform**, set the audience to **External**, then choose **Publish app**. In testing mode every link ends after seven days.
3. Create a client of type **Web application** with `https://<address>/api/gmail/oauth/callback` as redirect URI. Add one for each address the app answers on, and `http://localhost:<port>/api/gmail/oauth/callback` for your own computer.
4. Set `GMAIL_OAUTH_CLIENT_ID`, `GMAIL_OAUTH_CLIENT_SECRET`, `MAIL_VAULT_KEY` and `MCP_PUBLIC_ORIGIN` (`https://<address>`) on the server. Nobody can sign in while one is missing.
5. Set `ADMIN_EMAILS` to the addresses that may open `/admin`, separated by commas.

Until Google has verified the app, people see "Google hasn't verified this app" and at most 100 people can ever link. That number cannot be reset.

Keep `MAIL_VAULT_KEY`. With another key every link ends and people have to link again.

## Staying fast and within Gmail's limits

- Reads go out in bundles to one address (`src/gmail/client.ts`). Browsers ask Google's permission before each new address, so this halves the wait for every message.
- Each person has 6,000 units a minute. Guessing ahead stops at 3,500, so what the person asks for always has room. Answers Gmail holds back are asked for again with growing pauses.
- Headers are fetched once. After that `history.list` says what changed, every 30 seconds and when the tab comes back.
- Read marks, stars and archiving show at once and are undone if Gmail refuses.

## Reading formatted mail

Anybody can send any HTML. A browser's own parser needs minutes for 20 KB of the wrong kind, so `src/gmail/readable.ts` goes through a message once, takes its words and links, and stops after 200,000 letters or 50,000 steps. It never puts HTML on the page and requests nothing.

- What the sender hid stays hidden only when its own tag ends it. Otherwise the rest of the message would go with it, so that part is read again and shown.
- A link whose words name another site shows the real one behind them. That covers words that are a site or an address, or hold one starting with `www.` or `https://`. A name inside a sentence ("Sign in at example.com") is left alone: in ordinary mail these are mostly names like "ASP.NET".
- Subjects and names are cut at 2,000 letters, because one endless line in the list keeps a browser busy just as well.
- A long message is drawn in blocks that begin where a line ends, so nobody sees them. One long text in both directions (Hebrew or Arabic with Latin words) takes a browser many seconds, short ones do not.

## Nothing unsent is lost

`src/lib/unsent.ts` knows whether something is half written or on its way. Every reload the app starts itself has to ask it first (`restart`, or `useHeld` as on the account page), because phones close a page without asking.

## Checks

`pnpm --filter @workspace/mail-app run test:navigation` runs the screens and the whole app, and `node --test tests/gmail.test.mjs` (in `artifacts/mail-app`) the client. Both talk to `tests/fake-gmail.mjs`, a small mailbox that answers like Gmail. In `artifacts/api-server`, with a development database, `node tests/sign-in.mjs` checks signing in, sessions, the admin page and removal, and `node tests/gmail.mjs` checks linking. Google is played by `tests/google.mjs`.

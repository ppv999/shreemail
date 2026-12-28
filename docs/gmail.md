# Gmail

Any signed-in person can link their own Gmail account at `/gmail`. This page explains how that works and how to set it up. The trial inbox, AI and assistants never use linked mail.

## What is kept where

| Place | What |
| --- | --- |
| Database, `gmail_accounts` | One row for each person: address, access level, and Google's long-lived key sealed with `MAIL_VAULT_KEY` |
| Server memory | The current hour-long key, so several tabs share it |
| Browser memory | The hour-long key and the messages already read. Gone when the tab closes |
| Browser storage, `shreemail.gmail` | The person's account ID and `readonly`, `modify` or `none`, so the app opens on the right screen |

Mail travels between the browser and Google only. It never passes through this server.

## Linking

1. `POST /api/gmail {action: "start", access}` returns Google's address. The attempt (state, PKCE verifier, owner) travels in a sealed, HttpOnly cookie for ten minutes.
2. Google returns the person to `/api/gmail/oauth/callback`, which adds the code to that cookie and sends them to `/gmail?link=finish`.
3. The page, signed in as the same person, sends `{action: "finish"}`. Only now are the keys fetched and stored.

`GET /api/gmail` gives the browser its hour-long key. `renew` replaces a key Gmail refused, and `unlink` deletes the stored key and revokes it at Google. When Google has ended a link, the row keeps the address and loses the key.

Google ends every link to an address when one of them is revoked. So if somebody else here has linked the same address, `unlink` only deletes the person's own key and answers `shared`.

A page belongs to one address. When another tab links another one, the first page stops and says so.

## Setting up Google

1. In [Google Cloud](https://console.cloud.google.com/), create a project and enable the **Gmail API**.
2. In **Google Auth Platform**, set the audience to **External**, then choose **Publish app**. In testing mode every link ends after seven days.
3. Create a client of type **Web application** with `https://<address>/api/gmail/oauth/callback` as redirect URI. Add one for each address the app answers on.
4. Set `GMAIL_OAUTH_CLIENT_ID`, `GMAIL_OAUTH_CLIENT_SECRET`, `MAIL_VAULT_KEY` and `MCP_PUBLIC_ORIGIN` (`https://<address>`) on the server. Linking stays off while one is missing.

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

`pnpm --filter @workspace/mail-app run test:navigation` runs the screens and the whole app, and `node --test tests/gmail.test.mjs` (in `artifacts/mail-app`) the client. Both talk to `tests/fake-gmail.mjs`, a small mailbox that answers like Gmail. `node tests/gmail.mjs` (in `artifacts/api-server`, with a development database) checks linking.

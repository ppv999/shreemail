<img src="docs/images/banner.jpg" alt="ShreeMail. The fast inbox for your Gmail. A Labrador in a bow tie holds an envelope." width="100%">

**[Open ShreeMail](https://shreemail.onrender.com)** · [Try the demo](https://shreemail.onrender.com/demo) · [Run your own](#run-your-own) · [Privacy](https://shreemail.onrender.com/notices) · [MIT license](LICENSE)

ShreeMail is a web inbox for the Gmail account you already have. One key for each decision, one message on the screen, and nothing else asking for your attention.

## Fast

<img src="docs/images/keys.gif" alt="An inbox handled with the keyboard: next, archive, star, open, reply, send with ten seconds to undo" width="100%">

- **One key, one move — or one swipe on a phone.** Next, archive, star and reply, without reaching for the mouse. On a phone, swipe left to archive, right to star, and pull down to refresh.
- **It shows at once.** Your change is on the screen before Gmail has answered, and is taken back if Gmail refuses.
- **The next message is ready.** ShreeMail reads a little ahead, so opening one rarely means waiting.
- **Ten seconds to change your mind.** Every message you send can be called back.
- **Up to five Gmail accounts.** Each has a tab in the top bar, with its own drafts. Drag the tabs into your own order: the leftmost one opens first. One shortcut changes between them.

## Light and dark

<img src="docs/images/light-dark.png" alt="The same inbox in light and in dark, with a tab for each of three Gmail accounts" width="100%">

- **Quiet on purpose.** Compact rows, a proper reading typeface, no ads and no badges.
- **Yours to set.** Light or dark, four accent colors, text size, spacing, and optional Custom Trays (parts of your Gmail inbox by your own rules, the same in all your browsers; each email shows in one place).

## AI, with your own key

<img src="docs/images/ai.gif" alt="A message is summarized, a reply is suggested and rewritten, and nothing is sent until you send it" width="100%">

- **Bring an OpenAI or Anthropic key.** It is tested before it is saved, and stored encrypted.
- **Only when you press.** In your Gmail, AI reads nothing by itself. It never sends or deletes mail.
- **Easy on your budget.** A small model reads, a stronger one is used only for writing.
- **Clear when it fails.** Used-up credit, a refused key or a blocked model: you see the reason, and where to fix it.

*All mail, people and AI answers in these pictures are invented.*

## Private

Your mail travels between **your browser and Google**. The server keeps your account, when and how long you use the app, your AI settings, your trial inbox, the assistants you connect to it, and an encrypted key to each Gmail account you link. It does not keep your Gmail messages. Your browser keeps the top of your inbox list until you sign out, so it opens at once.

| | Goes through the ShreeMail server | Stored there |
|---|---|---|
| Reading, searching, downloading attachments, sending | No | No |
| What you use AI for | Yes, on its way to the provider you chose | No |
| What an assistant you connect reads and writes, in inboxes you open for it | Yes, on its way between Google and the assistant | Only a mail waiting for your **Send**, encrypted |
| Your Gmail links and AI key | Yes | Yes, encrypted |

Pictures in mail are not loaded, because they tell the sender that you opened it. [The privacy policy](https://shreemail.onrender.com/notices) says everything in full.

## Keys

| Key | In your Gmail |
|---|---|
| <kbd>J</kbd> <kbd>K</kbd> | Next, previous |
| <kbd>Enter</kbd> <kbd>Esc</kbd> | Open, back (or return to Inbox from a tray) |
| <kbd>[</kbd> <kbd>]</kbd> | Previous, next tray |
| <kbd>0</kbd> / <kbd>1</kbd>–<kbd>5</kbd> | Inbox / tray 1–5 |
| <kbd>Alt</kbd> <kbd>1</kbd>–<kbd>5</kbd> | Change between your Gmail accounts |
| <kbd>E</kbd> | Archive |
| <kbd>#</kbd> | Move to trash |
| <kbd>U</kbd> | Mark read or unread |
| <kbd>S</kbd> | Star |
| <kbd>Z</kbd> | Undo |
| <kbd>R</kbd> <kbd>A</kbd> <kbd>F</kbd> <kbd>C</kbd> | Reply, reply all, forward, compose |
| <kbd>/</kbd> | Search all your mail |
| <kbd>,</kbd> | Settings |
| <kbd>Menu</kbd> / <kbd>Shift</kbd> <kbd>F10</kbd> | Message menu (or Edit tray on a tray) |
| <kbd>Ctrl</kbd> <kbd>J</kbd> | Write with AI, while composing |
| <kbd>Ctrl</kbd> <kbd>Enter</kbd> | Send |
| <kbd>Ctrl</kbd> <kbd>K</kbd> | Command menu: every action, and any mail or draft by its words |
| <kbd>?</kbd> | All shortcuts |

On a Mac, use <kbd>⌘</kbd> instead of <kbd>Ctrl</kbd>, and <kbd>Option</kbd> or <kbd>Control</kbd> with a number for your accounts. Browsers on Linux keep <kbd>Alt</kbd> with a number for their own tabs, so click there. On a phone, swipe a message left to archive, swipe right to star, pull down to refresh, and use Back or the edge swipe to step back; see [On a phone](docs/phone.md).

## Two inboxes

- **Your Gmail**, as shown above. [Assistants](docs/assistants.md#real-gmail) such as Claude and ChatGPT can search it and write drafts if you open it for them. Only you can send.
- **A trial inbox** with sample mail. It also has reminders, an Important and Other split, and works with assistants over MCP. Nothing in it touches your Gmail, and nothing sent from it is delivered.

## Not there yet

- Pictures in mail are not shown (by design, to block tracking). **Open in Gmail** under each message leads to them.
- Tables and complex email layouts are simplified to formatted text.
- Attachments are not forwarded or added in the composer, and drafts with attachments or formatting made in Gmail open in Gmail so nothing is lost.

## Run your own

You need [Node.js 24](https://nodejs.org) and [pnpm 10](https://pnpm.io/installation), on macOS, Linux or WSL.

### See it in a minute

```sh
git clone https://github.com/ppv999/shreemail.git
cd shreemail
pnpm install
pnpm dev
```

Open <http://localhost:3000/demo>. No account, no database, no keys. The server beside it reports that `DATABASE_URL` is missing, and the demo does not need it.

### Use it with your Gmail

1. **Database.** Create an empty PostgreSQL 16 database, for example with Docker:

   ```sh
   docker run --name shreemail-db -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=shreemail -p 127.0.0.1:5432:5432 -d postgres:16
   ```

2. **Google.** Make a client as described in [Setting up Google](docs/gmail.md#setting-up-google), with the redirect address `http://localhost:3000/api/gmail/oauth/callback`.

3. **Settings.** Copy the example and fill it in. `openssl rand -hex 32` makes the `MAIL_VAULT_KEY`.

   ```sh
   cp .env.example .env
   ```

4. **Start.**

   ```sh
   pnpm db:push
   pnpm build
   pnpm start
   ```

   Open <http://localhost:3000>.

### Settings

| Name | What it is |
|---|---|
| `PORT` | Where the server listens |
| `MCP_PUBLIC_ORIGIN` | The one address people open, such as `https://mail.example.com`. Signing in works only there |
| `DATABASE_URL` | PostgreSQL connection |
| `MAIL_VAULT_KEY` | 64 hexadecimal characters that seal Gmail links and AI keys. Keep it: with another one, everybody has to connect again |
| `GMAIL_OAUTH_CLIENT_ID`, `GMAIL_OAUTH_CLIENT_SECRET` | The Google client |
| `GMAIL_MCP_OAUTH_CLIENT_ID`, `GMAIL_MCP_OAUTH_CLIENT_SECRET` | Optional. A second Google client, for [assistants in Gmail](docs/assistants.md#real-gmail) |
| `ADMIN_EMAILS` | Who may open `/admin`, which lists the people who use your copy |
| `GOOGLE_SITE_VERIFICATION` | Optional. The file name Google Search Console gives you |

### Put it online

[`render.yaml`](render.yaml) describes the whole service for [Render](https://render.com): one web service and one small database, on paid plans.

1. **Fork this repository**, and turn on Actions in your fork. Render publishes a version only after its checks pass.
2. **Make the privacy policy yours.** [`notices.html`](artifacts/mail-app/src/pages/notices.html) names the address, contact and server location of shreemail.onrender.com. Put in your own before anybody else signs in to your copy.
3. **Set your address** as `MCP_PUBLIC_ORIGIN` in `render.yaml`.
4. **Create a Blueprint** on Render from the `main` branch of your fork. Render asks for the secrets.
5. **Compare the address.** If Render gave you another one, correct `MCP_PUBLIC_ORIGIN` and the privacy policy, and push again. Then add `<your address>/api/gmail/oauth/callback` to your Google client.

Until Google has verified your copy, people see a warning when they sign in, and at most 100 Google accounts can be linked. For yourself and people you know, that is enough.

## How it is built

| Folder | What |
|---|---|
| `artifacts/mail-app` | The pages: React, Vite, Tailwind CSS, TanStack Query |
| `artifacts/api-server` | The server: Express, one process for pages, API and assistants |
| `lib/db` | The tables: PostgreSQL with Drizzle |
| `lib/api-spec` | The API as OpenAPI. The code in `lib/api-zod` and `lib/api-client-react` is generated from it |

More in [Signing in and Gmail](docs/gmail.md), [On a phone](docs/phone.md), [AI](docs/ai.md) and [Assistants](docs/assistants.md). To change something, start with [CONTRIBUTING.md](CONTRIBUTING.md). To report a weakness, see [SECURITY.md](SECURITY.md).

## The name

ShreeMail is named after Shree, a Labrador. The dog in the pictures was generated with AI and is not her.

## License

The code is under the [MIT license](LICENSE). The name ShreeMail, its logo and the pictures of the dog are not covered by it. Keep them in a copy you run for yourself or use to contribute here, and replace them in anything else you publish. The fonts Archivo, Newsreader and Google Sans are under the SIL Open Font License, included in `artifacts/mail-app/public/fonts`.

ShreeMail is an independent project. It is not made or endorsed by Google. Gmail is a trademark of Google LLC.

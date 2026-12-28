# Contributing

Bug reports, ideas and pull requests are welcome. For a larger change, please open an issue first.

## Start

`pnpm install`, then `pnpm dev`. The pages are on port 3000 and reload by themselves. The server runs behind them on port 3001. Restart it after changing its code. [README](README.md#run-your-own) has the settings.

## What to keep in mind

- **Speed comes first.** A key press has to show at once, on a slow computer and in a full inbox.
- **One visible button for each action.** The rest belongs to the keyboard.
- **Mail stays in the browser.** Nothing from Gmail goes through the server, except what somebody uses AI for.
- **Never put a sender's HTML on the page**, and never load a picture from a mail.
- **Never log** mail, keys or addresses.
- **Use invented mail** in tests, pictures and issues.
- When data is used in a new way, update `artifacts/mail-app/src/pages/notices.html`.

## Before a pull request

```sh
pnpm typecheck
pnpm --filter @workspace/mail-app run test:navigation
cd artifacts/mail-app && node --test tests/gmail.test.mjs
```

The server's tests do not read `.env`. Export `DATABASE_URL`, for a development database, and `MAIL_VAULT_KEY` in your shell. From `artifacts/api-server`:

```sh
node tests/sign-in.mjs
node tests/gmail.mjs
node tests/trial.mjs
node tests/personal.mjs
node tests/mcp.mjs
```

After `pnpm build`, `node tests/service.mjs` checks the built service. Google and the AI providers are played, so no test needs an account or a key.

After changing `lib/api-spec/openapi.yaml`, run `pnpm --filter @workspace/api-spec run codegen`.

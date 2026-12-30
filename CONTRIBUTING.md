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
pnpm --filter @workspace/mail-app run test:unit
```

The server's tests do not read `.env`. Export `DATABASE_URL`, for a development database, and `MAIL_VAULT_KEY` in your shell. From `artifacts/api-server`:

```sh
node tests/sign-in.mjs
node tests/gmail.mjs
node tests/trial.mjs
node tests/personal.mjs
node tests/mcp.mjs
node tests/gmail-mcp.mjs
```

After `pnpm build`, `node tests/service.mjs` checks the built service. Google and the AI providers are played, so no test needs an account or a key.

After changing `lib/api-spec/openapi.yaml`, run `pnpm --filter @workspace/api-spec run codegen`.

## Speed rules

Every version must pass these limits (stored in `.github/speed-limits.json`, where 1 KB is 1000 bytes). A limit changes only with the owner's yes.

- App's main file (`assets/index-*.js`, gzip): at most 125 KB
- Gmail screen's own file (`assets/gmail-*.js`, gzip): at most 40 KB
- First paint of the trial inbox on a slow phone line (first visit): at most 5% slower than the live version (`origin/main`)
- First message row of the trial inbox on a slow phone line (first visit, computer slowed 4 times): at most 5% slower than the live version (`origin/main`)
- Moving to the next message with `j` (computer slowed 4 times, median over 120 presses in the list and over 40 while reading): at most 50 ms
- All automatic tests pass

Run the size and judging checks after `pnpm build`:

```sh
node scripts/speed/check-sizes.mjs
node --test scripts/speed/judge.test.mjs
```

To run the full browser speed check locally against a built copy of `origin/main` (requires a localhost Postgres database and Chrome, or set `CHROME_PATH` to another browser file):

```sh
DATABASE_URL=postgresql://user:pass@127.0.0.1:5432/postgres node scripts/speed/measure.mjs --this . --live /path/to/built-main
```

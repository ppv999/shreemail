# AI with your own key

Everybody brings their own API key for OpenAI or Anthropic. The app has none, so nobody pays for anybody else, and without a key AI is simply off. A chat subscription is not an API key.

## What it does

| Where        | What                                        | When                |
| ------------ | ------------------------------------------- | ------------------- |
| Open message | Summary, three suggested replies            | A click             |
| Composing    | Write, shorten, correct, change a selection | ⌘J or Ctrl J        |
| Trial inbox  | Questions about the mail, with sources      | A click             |
| Trial inbox  | Automatic drafts for review                 | Only if switched on |

AI never sends, deletes or changes mail. In Gmail it starts only when the person presses something.

## Which model does what

`artifacts/api-server/src/lib/ai-models.ts` holds the whole choice. A small model reads (summaries, replies, questions) and costs a fraction of a cent. A stronger one is asked only for writing, where the words matter. To use other models, change the names there. The settings, the key test and the error messages follow.

To save the person's money, a mail is also stripped before a summary or suggested replies: long web addresses lose all but their site, blank space collapses, and long texts are cut. The browser keeps these answers, so that nobody pays twice for the same summary. Help with writing gets the draft as it is and the first 6,000 letters of the message being answered. Answers have an upper limit, both models work at low effort, and nothing is retried by itself.

## A key is tested when it is saved

`configure` asks every model the app uses for one word, all at the same time. Only if all of them answer does the key count as **Accepted** and get stored, sealed with `MAIL_VAULT_KEY`. A key that is far too short or belongs to the other provider is refused without asking anybody. _Test key_ repeats the test later.

## When AI does not answer

`ai-errors.ts` turns the provider's error into one sentence with the reason and a link to the page where the person can fix it: a refused key, used-up credit, a spending limit, a payment problem, a model the key may not use, too many requests, an overloaded model, no connection. Where the reason is unknown, the provider's short error code is shown. The rest of what it wrote is never passed on or logged, because it can contain a part of the key or of the mail.

## Gmail

Before the first use the app shows what will be sent and to whom, and asks. The answer is stored for the provider in use (`personal_ai.gmail`). Changing the provider ends it, so the app asks again, also on the way back. The page marks text from Gmail, and the server refuses marked text without the agreement. _AI settings_ under **Aa** takes it back.

The text goes from the browser through this server to the provider. Neither the text nor the answer is stored or logged. Google does not allow training AI models on Gmail data, and wants the privacy policy to name who receives it. Keep `src/pages/notices.html` true when something changes here.

## Limits

Six requests a minute and thirty a day for each person, automatic drafts included, and six key tests in ten minutes.

## Tests

From `artifacts/api-server`, `node tests/personal.mjs` runs against a development database with played providers. It needs no key and costs nothing.

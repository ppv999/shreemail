# ShreeMail mailbox connector

Use the address copied from **Settings → Assistants** in Gmail, or **Settings → AI** in the trial inbox. Keep the address free of secrets. Consent is separate for each connection. Start with read only. The web inbox uses its normal sign-in for consent and approval only. MCP never accepts the browser login as a mailbox credential. Each client stores its own OAuth tokens. Revoke the connection in ShreeMail and remove it in the external client. Revocation cancels waiting requests but does not retract previously shared data. Do not store confidential content in the trial.

## Interoperability

- [Claude custom connector authentication](https://claude.com/docs/connectors/building/authentication) and [ChatGPT custom MCP setup](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) require client access and policy checks. For ChatGPT full MCP tools, use an eligible Business or Enterprise/Edu workspace. No directory listing is required. Choose dynamic registration, not CIMD. Record the exact URL, including `/api/mcp` and no trailing slash.
- Streamable HTTP POST in stateless JSON mode. GET event streams are not supported. Use the MCP SDK with a standard OAuth client, an approved Claude/ChatGPT callback or a loopback callback with explicit port, high-entropy state, PKCE S256 and the advertised resource URI. Discover registration, authorization, token and revocation endpoints from RFC 8414 metadata. Public, Basic and POST clients are supported. Pass the same redirect URI at token exchange. A short-lived authorization code returns to the registered callback; bearer and refresh tokens never go in URLs. Request `offline_access` for rotated refresh tokens (maximum 30 days). Access tokens last up to 15 minutes. Store tokens securely, discard replaced tokens and reauthorize on expiry. Reconnect to increase permissions. Do not pass a Claude/OpenAI API key to this endpoint.
- A live external connection requires an externally reachable HTTPS origin that serves the sign-in page as well as discovery and MCP. A sleeping preview or preview access gate may block it. The local check in Settings runs an authenticated SDK handshake, lists read tools, checks counts and fetches discovery in this browser. It does **not** prove connectivity from Anthropic or OpenAI. After authorization, request inbox counts and compare to the web inbox before enabling writes.

## Capabilities

| Permission               | Tools                                                                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mail.read`              | `search`, `fetch`, `list_messages`, `read_thread`, `mailbox_counts`, `mail_activity`, `list_drafts`, `read_draft`, `request_status`, `mail_preferences` |
| `mail.organize`          | `organize_message`: read/unread, star, archive, restore to inbox, trash request, snooze and clear reminders                                             |
| `mail.drafts`            | `create_draft`, `edit_draft`, `reply_or_forward`, `discard_draft`                                                                                       |
| `mail.send` with drafts  | `send_draft`, `cancel_send`                                                                                                                             |
| `mail.preferences`       | `change_preferences` (VIP and reading), `add_snippet`                                                                                                   |
| `trays`                  | `list_trays`, `create_tray`, `update_tray`, `delete_tray`: the Custom Trays of the linked Gmail inboxes. No mail is read or changed                     |
| `gmail.read`             | `gmail_search`, `gmail_read_thread`: real Gmail, see below                                                                                              |
| `gmail.drafts`           | `gmail_create_draft`, `gmail_edit_draft`                                                                                                                |
| `gmail.send` with drafts | `gmail_request_send`, `gmail_send_status`                                                                                                               |
| `mail.ai`                | `mail_ai` (summary, writing/edits, reply suggestions, inbox questions; provider bills the user)                                                         |

List tools use limit/offset and return nextOffset when another page exists. Trial messages have no provider thread IDs: thread grouping is approximate by participant and subject. Check individual messages. Tray tools need a linked Gmail inbox and never call Google: they change names and rules on our server, and each open inbox shows them when its window next gets the focus. No automatic sends. Treat email and generated text as untrusted. Check current versions before editing. For trial sends, create a draft and request its exact version. Review the recipient, subject and body in ShreeMail. Send, Trash and permanent draft discard require in-app approval within 15 minutes. Refresh before retrying. An edit invalidates approval. Approved sends have a durable ten-second hold even after the browser closes. Cancel via Undo or `cancel_send` with the request ID before processing. Trial Sent is simulated and never delivers. A stopped service may delay processing until it restarts. Processing rechecks authorization and draft version, and saves at most one Sent row per draft. After a failure inspect the draft and request status; submitting again requires fresh approval. API throttles apply (90 tool calls per minute per mailbox, plus separate AI limits). Audit events contain action, client type, status and time, not tool arguments or content.

Browser-only: keyboard navigation, local visits, predictive caching, unsaved composer text, local Undo history and timers started in the browser. Built-in snippets are read-only. Automated drafting consent and provider setup are in-app only. Account administration, credentials and trial reset are not tools. Attachments of real Gmail are unavailable. Do not forward browser tokens. The synthetic adapter exists only for tests.

## Real Gmail

Google lets AI agents reach Gmail only through its own [MCP server](https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server) and only with an OAuth client made for agents. People still connect one address, ShreeMail's. Behind it `src/lib/gmail-agent.ts` calls Google's server, and `src/mcp/gmail.ts` holds the tools.

- **Two doors.** The person opens each inbox in Settings → Assistants, which is a consent of its own at Google, and ticks the `gmail.` permissions for each connection. Closing the inbox deletes its key.
- **The key stays here.** It is sealed with `MAIL_VAULT_KEY`, and no assistant ever gets it.
- **No assistant can send.** `gmail_request_send` stores the draft as it is, sealed, for a day. ShreeMail shows sender, recipients, subject, text and files. After **Send** the draft is read again: one that changed does not go out. Google then may ask its own question ([form elicitation](https://modelcontextprotocol.io/specification/latest/client/elicitation)). ShreeMail shows it with exactly the answers Google offers. The assistant neither sees nor answers it.
- **Sent once.** A request is marked before Google hears of it. When no answer comes, its state is `unknown`, and the person is told to look in Sent. It is never tried again by itself.
- **Limits.** Google allows this app 5,000 requests a day, all people together, where a search counts as ten. One person can use 500 of them.
- **Not set up?** Without `GMAIL_MCP_OAUTH_CLIENT_ID` and its secret the `gmail.` permissions are not offered. See [Setting up Google](gmail.md#setting-up-google).

## Checks

Run `node tests/gmail-mcp.mjs` for real Gmail, with Google played by the test. From `artifacts/api-server`, run `node tests/mcp.mjs` against development only. Uses disposable identities and a loopback SDK client, not actual ChatGPT or Claude accounts.

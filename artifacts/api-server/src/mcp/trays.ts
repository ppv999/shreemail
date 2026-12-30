import { randomUUID } from "node:crypto";
import {
  describeRule,
  MAX_DISPLAYED_TRAYS,
  MAX_RULE_LENGTH,
  MAX_SAVED_TRAYS,
  MAX_TRAY_NAME,
  parseTrayRule,
  type ResolvedTray,
  type TrayState,
} from "@workspace/trays";
import { withNewTray, withTrayChange } from "@workspace/trays/edit";
import { z } from "zod";
import { linksOf } from "../lib/gmail";
import { MailError } from "../lib/mail-error";
import { trays } from "../lib/trays";
import type { AddTool } from "./tools";

const scope = "trays";
const inbox = z
  .email()
  .max(320)
  .optional()
  .describe("Gmail address of the linked inbox. Without it, the first one.");
const name = z.string().trim().min(1).max(MAX_TRAY_NAME);
const rule = z
  .string()
  .max(MAX_RULE_LENGTH)
  .describe(
    'Conditions: from:, to:, subject:, label:, has:attachment, is:unread, is:starred. Join with & or |, group with ( ). from:@acme.com is a whole domain, subject:"two words" needs quotes. No plain words and no negation. Example: (from:ana@acme.com | from:@globex.com) & is:unread',
  );
const position = z
  .int()
  .min(1)
  .max(MAX_SAVED_TRAYS)
  .optional()
  .describe(
    "Place from the left, starting at 1. An email shows only in the first displayed tray that it fits.",
  );
const displayed = z
  .boolean()
  .optional()
  .describe(
    `Whether it has a tab above the inbox. At most ${MAX_DISPLAYED_TRAYS} do.`,
  );

const show = (tray: ResolvedTray) => ({
  id: tray.id,
  name: tray.name,
  rule: tray.rule,
  displayed: tray.displayed,
  shows: describeRule(tray.tree),
});
const listed = ({ trays }: TrayState) =>
  trays.map((tray, i) => ({ position: i + 1, ...show(tray) }));

/** What is wrong with a rule, with the readings to choose from. */
function check(rule: string | undefined) {
  if (rule === undefined) return;
  const read = parseTrayRule(rule);
  if (read.ok) return;
  throw new MailError(
    400,
    [read.error, ...(read.suggestions ?? []).map((one) => one.rule)].join("\n"),
  );
}
/** One change by an assistant, and all trays after it. */
async function change(
  owner: string,
  address: string | undefined,
  apply: (
    state: TrayState,
  ) => { ok: true; state: TrayState } | { ok: false; error: string },
) {
  const after = await trays(owner, address, (state) => {
    const done = apply(state);
    if (!done.ok) throw new MailError(400, done.error);
    return done.state;
  });
  return { inbox: after.address, trays: listed(after.state) };
}
function moved(state: TrayState, id: string, position?: number) {
  if (!position) return state;
  const list = state.trays.filter((tray) => tray.id !== id);
  list.splice(
    position - 1,
    0,
    state.trays.find((tray) => tray.id === id)!,
  );
  return { ...state, trays: list };
}

/** Custom Trays of the real Gmail inbox. Nothing here reads or changes mail. */
export function addTrayTools(add: AddTool, owner: string) {
  add(
    "list_trays",
    scope,
    "List the linked Gmail inboxes with their Custom Trays (filtered views of the inbox), in order. Returns names and rules, no mail.",
    z.object({}),
    async () => ({
      inboxes: await Promise.all(
        (await linksOf(owner)).map(async ({ address }) => ({
          inbox: address,
          trays: listed((await trays(owner, address)).state),
        })),
      ),
      limits: { saved: MAX_SAVED_TRAYS, displayed: MAX_DISPLAYED_TRAYS },
    }),
  );
  add(
    "create_tray",
    scope,
    "Create a Custom Tray in a Gmail inbox. It filters the view and never moves or changes mail.",
    z.object({ inbox, name, rule, displayed, position }),
    ({ inbox, position, ...input }) => {
      check(input.rule);
      const id = "tray-" + randomUUID().slice(0, 8);
      return change(owner, inbox, (state) => {
        const done = withNewTray(state, id, input);
        return done.ok
          ? { ok: true, state: moved(done.state, id, position) }
          : done;
      });
    },
    "create",
  );
  add(
    "update_tray",
    scope,
    "Rename a Custom Tray, change its rule, show or hide its tab, or move it. Take the ID from list_trays.",
    z.object({
      inbox,
      id: z.string().max(64),
      name: name.optional(),
      rule: rule.optional(),
      displayed,
      position,
    }),
    ({ inbox, id, position, ...patch }) => {
      check(patch.rule);
      return change(owner, inbox, (state) => {
        const done = withTrayChange(state, id, patch);
        return done.ok
          ? { ok: true, state: moved(done.state, id, position) }
          : done;
      });
    },
    "write",
  );
  add(
    "delete_tray",
    scope,
    "Delete a Custom Tray. Its mail stays in the inbox. Only when the person asked for it.",
    z.object({ inbox, id: z.string().max(64) }),
    ({ inbox, id }) =>
      change(owner, inbox, (state) => {
        const left = state.trays.filter((tray) => tray.id !== id);
        return left.length < state.trays.length
          ? { ok: true, state: { ...state, trays: left } }
          : { ok: false, error: "Tray not found." };
      }),
    "destructive",
  );
}

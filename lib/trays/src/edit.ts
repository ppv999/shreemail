import {
  MAX_DISPLAYED_TRAYS,
  MAX_SAVED_TRAYS,
  parseTrayRule,
  toGmailQuery,
  validateTrayName,
  type ResolvedTray,
  type TrayState,
} from "./index";

// Changes to the trays. Apart, because the inbox opens without them.

const TOO_MANY = `At most ${MAX_DISPLAYED_TRAYS} trays can be displayed at once.`;

type Changed =
  | { ok: true; state: TrayState; tray: ResolvedTray }
  | { ok: false; error: string };
export type TrayInput = { name: string; rule: string; displayed?: boolean };

/** The trays with one more. It is displayed while there is room for it. */
export function withNewTray(
  state: TrayState,
  id: string,
  input: TrayInput,
): Changed {
  if (state.trays.length >= MAX_SAVED_TRAYS)
    return {
      ok: false,
      error: `You can save up to ${MAX_SAVED_TRAYS} trays.`,
    };
  const error = validateTrayName(input.name);
  if (error) return { ok: false, error };
  const rule = input.rule.trim();
  const parsed = parseTrayRule(rule);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const room =
    state.trays.filter((t) => t.displayed).length < MAX_DISPLAYED_TRAYS;
  const displayed = input.displayed ?? room;
  if (displayed && !room) return { ok: false, error: TOO_MANY };
  const tray = {
    id,
    name: input.name.trim(),
    rule,
    displayed,
    tree: parsed.tree,
    query: toGmailQuery(parsed.tree),
  };
  return { ok: true, state: { ...state, trays: [...state.trays, tray] }, tray };
}

/** The trays with one of them changed. */
export function withTrayChange(
  state: TrayState,
  id: string,
  patch: Partial<TrayInput>,
): Changed {
  const at = state.trays.findIndex((t) => t.id === id);
  if (at < 0) return { ok: false, error: "Tray not found." };
  const tray = { ...state.trays[at] };
  if (patch.name !== undefined) tray.name = patch.name.trim();
  const error = validateTrayName(tray.name);
  if (error) return { ok: false, error };
  if (patch.rule !== undefined) {
    tray.rule = patch.rule.trim();
    const parsed = parseTrayRule(tray.rule);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    tray.tree = parsed.tree;
    tray.query = toGmailQuery(parsed.tree);
  }
  if (
    patch.displayed &&
    !tray.displayed &&
    state.trays.filter((t) => t.displayed).length >= MAX_DISPLAYED_TRAYS
  )
    return { ok: false, error: TOO_MANY };
  tray.displayed = patch.displayed ?? tray.displayed;
  const trays = state.trays.slice();
  trays[at] = tray;
  return { ok: true, state: { ...state, trays }, tray };
}

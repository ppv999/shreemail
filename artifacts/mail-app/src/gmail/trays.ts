import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  formatRuleTerm,
  MAX_RULE_TERMS,
  parseTrayRule,
  toGmailQuery,
  withoutTrays,
  type RuleNode,
} from "./tray-rule";

export const MAX_SAVED_TRAYS = 20;
export const MAX_DISPLAYED_TRAYS = 5;
export const MAX_TRAY_NAME = 24;

export type CustomTray = {
  id: string;
  name: string;
  /** Exact rule line in the style the person typed. */
  rule: string;
  displayed: boolean;
};

export type ResolvedTray = CustomTray & {
  tree: RuleNode;
  /** Compiled Gmail search query, always scoped to `in:inbox`. */
  query: string;
};

/** One tab above the list. A message is in the first one that it fits. */
export type TrayView = {
  /** What it shows. The Inbox has no rule: it shows all the rest. */
  tree?: RuleNode;
  query: string;
  /** The rules of the trays that come before it. */
  before: RuleNode[];
};

export type TrayState = {
  showIcon: boolean;
  trays: ResolvedTray[];
};

type StoredShape = {
  v: 1;
  showIcon: boolean;
  trays: CustomTray[];
};

const KEY_PREFIX = "shreemail.trays:";
const EMPTY_STATE: TrayState = Object.freeze({
  showIcon: true,
  trays: [],
});

const PUBLIC_MAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.co.uk",
  "yahoo.co.in",
  "yahoo.ca",
  "yahoo.fr",
  "yahoo.de",
  "yahoo.co.jp",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "fastmail.com",
  "fastmail.fm",
  "zoho.com",
  "zohomail.com",
  "gmx.com",
  "gmx.net",
  "gmx.de",
  "mail.com",
  "yandex.com",
  "yandex.ru",
  "hey.com",
  "tutanota.com",
  "tuta.com",
  "tuta.io",
  "comcast.net",
  "verizon.net",
  "att.net",
  "sbcglobal.net",
  "cox.net",
  "qq.com",
  "163.com",
  "126.com",
  "naver.com",
  "web.de",
  "orange.fr",
  "free.fr",
  "libero.it",
  "wp.pl",
  "o2.pl",
]);

export function normalizeAccount(address: string): string {
  return address.trim().toLowerCase();
}

export function traysStorageKey(address: string): string {
  const norm = normalizeAccount(address);
  return norm ? KEY_PREFIX + norm : "";
}

export function accountDomain(address: string): string {
  const norm = normalizeAccount(address);
  const at = norm.lastIndexOf("@");
  if (at < 0) return "";
  return norm.slice(at + 1);
}

export function isPublicMailDomain(domain: string): boolean {
  return PUBLIC_MAIL_DOMAINS.has(domain.trim().toLowerCase());
}

export function validateTrayName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Enter a tray name.";
  if (Array.from(trimmed).length > MAX_TRAY_NAME) {
    return `Tray name must be ${MAX_TRAY_NAME} characters or fewer.`;
  }
  return null;
}

const EMAIL_RE = /^[^\s@<>,;"\\\x00-\x1F\x7F]+@[^\s@<>,;"\\\x00-\x1F\x7F]+\.[^\s@<>,;"\\\x00-\x1F\x7F]+$/;
const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const TRAY_ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;

export function parseVipAddresses(
  raw: string,
): { addresses: string[]; rule: string } | { error: string } {
  const parts = raw
    .split(/[\r\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) {
    return { error: "Enter at least one email address." };
  }
  const seen = new Set<string>();
  const addresses: string[] = [];
  for (const part of parts) {
    const angle = /<([^<>]+)>/.exec(part);
    const cleaned = (angle ? angle[1] : part).trim().replace(/^["']|["']$/g, "");
    if (!EMAIL_RE.test(cleaned)) {
      return {
        error: `"${part}" does not look like an email address. Enter addresses one per line or separated by commas.`,
      };
    }
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      addresses.push(cleaned);
    }
  }
  if (addresses.length > MAX_RULE_TERMS) {
    return { error: `Enter at most ${MAX_RULE_TERMS} addresses.` };
  }
  const rule = addresses
    .map((addr) => formatRuleTerm({ type: "term", field: "from", value: addr }))
    .join(" | ");
  return { addresses, rule };
}

export function parseTeamDomain(
  raw: string,
): { domain: string; rule: string } | { error: string } {
  let cleaned = raw.trim().toLowerCase();
  cleaned = cleaned.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (cleaned.includes("@")) {
    cleaned = cleaned.slice(cleaned.lastIndexOf("@") + 1);
  }
  cleaned = cleaned.replace(/^@+/, "").trim();
  if (!DOMAIN_RE.test(cleaned)) {
    return { error: "Enter a domain such as company.com." };
  }
  return {
    domain: cleaned,
    rule: formatRuleTerm({ type: "term", field: "from", value: `@${cleaned}` }),
  };
}

export const STATIC_PRESETS = [
  { id: "unread", name: "Unread", rule: "is:unread" },
  { id: "starred", name: "Starred", rule: "is:starred" },
  { id: "attachments", name: "With attachments", rule: "has:attachment" },
] as const;

function sanitizeState(raw: unknown): TrayState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return EMPTY_STATE;
  }
  const record = raw as Record<string, unknown>;
  const showIcon = record.showIcon !== false;
  if (!Array.isArray(record.trays)) {
    return { showIcon, trays: [] };
  }
  const seenIds = new Set<string>();
  const trays: ResolvedTray[] = [];
  let displayedCount = 0;

  for (const item of record.trays) {
    if (trays.length >= MAX_SAVED_TRAYS) break;
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    const rule = typeof entry.rule === "string" ? entry.rule.trim() : "";
    if (!TRAY_ID_RE.test(id) || id.toLowerCase() === "inbox" || seenIds.has(id))
      continue;
    if (validateTrayName(name)) continue;
    const parsed = parseTrayRule(rule);
    if (!parsed.ok) continue;

    let displayed = entry.displayed === true;
    if (displayed && displayedCount >= MAX_DISPLAYED_TRAYS) {
      displayed = false;
    }
    if (displayed) displayedCount++;
    seenIds.add(id);
    trays.push({
      id,
      name,
      rule,
      displayed,
      tree: parsed.tree,
      query: toGmailQuery(parsed.tree),
    });
  }

  return { showIcon, trays };
}

const cache = new Map<string, { raw: string | null; state: TrayState }>();
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

function readRaw(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function loadTrays(address: string): TrayState {
  const key = traysStorageKey(address);
  if (!key) return EMPTY_STATE;
  const raw = readRaw(key);
  const hit = cache.get(key);
  if (hit && hit.raw === raw) return hit.state;
  let state: TrayState = EMPTY_STATE;
  if (raw) {
    try {
      state = sanitizeState(JSON.parse(raw));
    } catch {
      state = EMPTY_STATE;
    }
  }
  cache.set(key, { raw, state });
  return state;
}

function persist(address: string, state: TrayState): boolean {
  const key = traysStorageKey(address);
  if (!key) return false;
  const payload: StoredShape = {
    v: 1,
    showIcon: state.showIcon,
    trays: state.trays.map(({ id, name, rule, displayed }) => ({
      id,
      name,
      rule,
      displayed,
    })),
  };
  const serialized = JSON.stringify(payload);
  let saved = true;
  try {
    localStorage.setItem(key, serialized);
  } catch {
    saved = false;
  }
  cache.set(key, { raw: saved ? serialized : readRaw(key), state });
  notify();
  return saved;
}

function makeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return "tray-" + crypto.randomUUID().slice(0, 8);
  }
  return "tray-" + Math.random().toString(36).slice(2, 10);
}

export function addTray(
  address: string,
  input: { name: string; rule: string; displayed?: boolean },
): { ok: true; tray: ResolvedTray; saved: boolean } | { ok: false; error: string } {
  const current = loadTrays(address);
  if (current.trays.length >= MAX_SAVED_TRAYS) {
    return {
      ok: false,
      error: `You can save up to ${MAX_SAVED_TRAYS} trays.`,
    };
  }
  const nameErr = validateTrayName(input.name);
  if (nameErr) return { ok: false, error: nameErr };
  const trimmedRule = input.rule.trim();
  const parsed = parseTrayRule(trimmedRule);
  if (!parsed.ok) return { ok: false, error: parsed.error };

  const displayedCount = current.trays.filter((t) => t.displayed).length;
  const wantDisplay =
    input.displayed !== undefined
      ? input.displayed
      : displayedCount < MAX_DISPLAYED_TRAYS;
  if (wantDisplay && displayedCount >= MAX_DISPLAYED_TRAYS) {
    return {
      ok: false,
      error: `At most ${MAX_DISPLAYED_TRAYS} trays can be displayed at once.`,
    };
  }

  const tray: ResolvedTray = {
    id: makeId(),
    name: input.name.trim(),
    rule: trimmedRule,
    displayed: wantDisplay,
    tree: parsed.tree,
    query: toGmailQuery(parsed.tree),
  };
  const saved = persist(address, {
    ...current,
    trays: [...current.trays, tray],
  });
  return { ok: true, tray, saved };
}

export function updateTray(
  address: string,
  id: string,
  patch: { name?: string; rule?: string; displayed?: boolean },
): { ok: true; tray: ResolvedTray; saved: boolean } | { ok: false; error: string } {
  const current = loadTrays(address);
  const idx = current.trays.findIndex((t) => t.id === id);
  if (idx < 0) return { ok: false, error: "Tray not found." };
  const prev = current.trays[idx];

  const nextName = patch.name !== undefined ? patch.name.trim() : prev.name;
  const nameErr = validateTrayName(nextName);
  if (nameErr) return { ok: false, error: nameErr };

  const nextRule = patch.rule !== undefined ? patch.rule.trim() : prev.rule;
  let tree = prev.tree;
  let query = prev.query;
  if (patch.rule !== undefined) {
    const parsed = parseTrayRule(nextRule);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    tree = parsed.tree;
    query = toGmailQuery(parsed.tree);
  }

  const nextDisplayed =
    patch.displayed !== undefined ? patch.displayed : prev.displayed;
  if (nextDisplayed && !prev.displayed) {
    const displayedCount = current.trays.filter((t) => t.displayed).length;
    if (displayedCount >= MAX_DISPLAYED_TRAYS) {
      return {
        ok: false,
        error: `At most ${MAX_DISPLAYED_TRAYS} trays can be displayed at once.`,
      };
    }
  }

  const tray: ResolvedTray = {
    id: prev.id,
    name: nextName,
    rule: nextRule,
    displayed: nextDisplayed,
    tree,
    query,
  };
  const nextTrays = current.trays.slice();
  nextTrays[idx] = tray;
  const saved = persist(address, { ...current, trays: nextTrays });
  return { ok: true, tray, saved };
}

export function removeTray(address: string, id: string): boolean {
  const current = loadTrays(address);
  const nextTrays = current.trays.filter((t) => t.id !== id);
  if (nextTrays.length === current.trays.length) return true;
  return persist(address, { ...current, trays: nextTrays });
}

export function moveTray(
  address: string,
  id: string,
  delta: -1 | 1,
): boolean {
  const current = loadTrays(address);
  const idx = current.trays.findIndex((t) => t.id === id);
  const target = idx + delta;
  if (idx < 0 || target < 0 || target >= current.trays.length) return true;
  const nextTrays = current.trays.slice();
  const [moved] = nextTrays.splice(idx, 1);
  nextTrays.splice(target, 0, moved);
  return persist(address, { ...current, trays: nextTrays });
}

export function setShowTrayIcon(address: string, showIcon: boolean): boolean {
  const current = loadTrays(address);
  if (current.showIcon === showIcon) return true;
  return persist(address, { ...current, showIcon });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTrays(address: string) {
  const norm = normalizeAccount(address);
  const state = useSyncExternalStore(
    subscribe,
    () => (norm ? loadTrays(norm) : EMPTY_STATE),
  );

  useEffect(() => {
    if (!norm) return;
    const key = traysStorageKey(norm);
    const onStorage = (e: StorageEvent) => {
      if (e.key === key || e.key === null) {
        cache.delete(key);
        notify();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [norm]);

  const { displayedTrays, rest } = useMemo(() => {
    const before: RuleNode[] = [];
    const displayedTrays = state.trays
      .filter((t) => t.displayed)
      .map((t) => {
        const view = {
          ...t,
          query: t.query + withoutTrays(before),
          before: [...before],
        };
        before.push(t.tree);
        return view;
      });
    const rest: TrayView | null = before.length
      ? { query: "in:inbox" + withoutTrays(before), before }
      : null;
    return { displayedTrays, rest };
  }, [state.trays]);

  return {
    trays: state.trays,
    displayedTrays,
    /** The Inbox beside them: what is in none of these trays. */
    rest,
    showIcon: state.showIcon,
    add: (input: { name: string; rule: string; displayed?: boolean }) =>
      addTray(norm, input),
    update: (
      id: string,
      patch: { name?: string; rule?: string; displayed?: boolean },
    ) => updateTray(norm, id, patch),
    remove: (id: string) => removeTray(norm, id),
    move: (id: string, delta: -1 | 1) => moveTray(norm, id, delta),
    setShowIcon: (show: boolean) => setShowTrayIcon(norm, show),
  };
}

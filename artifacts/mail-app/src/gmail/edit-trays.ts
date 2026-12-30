import {
  withNewTray,
  withTrayChange,
  type TrayInput,
} from "@workspace/trays/edit";
import {
  formatRuleTerm,
  MAX_RULE_TERMS,
  normalizeAccount,
  type ResolvedTray,
} from "./tray-rule";
import { loadTrays, persist, useTrays } from "./trays";

// What Settings needs to make and change trays. It loads with Settings.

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

export function accountDomain(address: string): string {
  const norm = normalizeAccount(address);
  const at = norm.lastIndexOf("@");
  if (at < 0) return "";
  return norm.slice(at + 1);
}

export function isPublicMailDomain(domain: string): boolean {
  return PUBLIC_MAIL_DOMAINS.has(domain.trim().toLowerCase());
}

const EMAIL_RE =
  /^[^\s@<>,;"\\\x00-\x1F\x7F]+@[^\s@<>,;"\\\x00-\x1F\x7F]+\.[^\s@<>,;"\\\x00-\x1F\x7F]+$/;
const DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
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
    const cleaned = (angle ? angle[1] : part)
      .trim()
      .replace(/^["']|["']$/g, "");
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

function makeId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return "tray-" + crypto.randomUUID().slice(0, 8);
  }
  return "tray-" + Math.random().toString(36).slice(2, 10);
}

type Result =
  | { ok: true; tray: ResolvedTray; saved: boolean }
  | { ok: false; error: string };

export function addTray(address: string, input: TrayInput): Result {
  const done = withNewTray(loadTrays(address), makeId(), input);
  if (!done.ok) return done;
  return { ok: true, tray: done.tray, saved: persist(address, done.state) };
}

export function updateTray(
  address: string,
  id: string,
  patch: Partial<TrayInput>,
): Result {
  const done = withTrayChange(loadTrays(address), id, patch);
  if (!done.ok) return done;
  return { ok: true, tray: done.tray, saved: persist(address, done.state) };
}

export function removeTray(address: string, id: string): boolean {
  const current = loadTrays(address);
  const nextTrays = current.trays.filter((t) => t.id !== id);
  if (nextTrays.length === current.trays.length) return true;
  return persist(address, { ...current, trays: nextTrays });
}

export function moveTray(address: string, id: string, delta: -1 | 1): boolean {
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

/** The trays of an inbox, and all that can be done with them. */
export function useTrayEdits(address: string) {
  return {
    ...useTrays(address),
    add: (input: TrayInput) => addTray(address, input),
    update: (id: string, patch: Partial<TrayInput>) =>
      updateTray(address, id, patch),
    remove: (id: string) => removeTray(address, id),
    move: (id: string, delta: -1 | 1) => moveTray(address, id, delta),
    setShowIcon: (show: boolean) => setShowTrayIcon(address, show),
  };
}

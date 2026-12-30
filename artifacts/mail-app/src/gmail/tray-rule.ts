import type { RuleNode } from "@workspace/trays";
import type { Message } from "./message";

export * from "@workspace/trays";

function evalTray(
  tree: RuleNode,
  message: Message,
  mode: "preview" | "stay" | "now",
): boolean {
  const has = (label: string) => message.labels.includes(label);
  if (!has("INBOX") || has("TRASH") || has("SPAM")) return false;

  const evalNode = (node: RuleNode): boolean => {
    if (node.type !== "term") {
      return node.type === "and"
        ? node.items.every(evalNode)
        : node.items.some(evalNode);
    }
    if (!("value" in node)) {
      if (node.field === "is:unread") return has("UNREAD");
      if (node.field === "is:starred") return has("STARRED");
      return message.hasAttachments || mode !== "preview";
    }
    if (mode === "stay") return true;
    switch (node.field) {
      case "from":
        return message.from.toLowerCase().includes(node.value.toLowerCase());
      case "to":
        return (
          message.to.toLowerCase().includes(node.value.toLowerCase()) ||
          message.cc.toLowerCase().includes(node.value.toLowerCase())
        );
      case "subject":
        return message.subject.toLowerCase().includes(node.value.toLowerCase());
      case "label": {
        if (mode === "now") return true;
        const wanted = node.value.toLowerCase();
        return message.labels.some((l) => l.toLowerCase() === wanted);
      }
    }
  };

  return evalNode(tree);
}

/**
 * Evaluates a tray rule against an already-known INBOX message in memory.
 * - `mode: "preview"` (before Gmail answers): conservative, never invents
 *   matches for unknown server-only fields (`label:` or unloaded attachments).
 * - `mode: "stay"` (for a message Gmail already returned for this tray):
 *   counts immutable/server-matched fields (`from:`, `to:`, `subject:`,
 *   `label:`, `has:attachment`) as matching while checking live labels
 *   (`INBOX`, `TRASH`, `SPAM`, `UNREAD`, `STARRED`).
 */
export function matchesTrayMessage(
  tree: RuleNode,
  message: Message,
  mode: "preview" | "stay",
): boolean {
  return evalTray(tree, message, mode);
}

/**
 * Whether a message Gmail returned for this tray still belongs in it now.
 * Leaves when it left the inbox or went to Trash or Spam, when the loose stay
 * check already fails, or when its unread or starred state changed since Gmail
 * returned it and the strict rule was true as returned and is false now
 * (counting unknown `label:` and `has:attachment` terms as true for `now`).
 */
export function staysInTray(
  tree: RuleNode,
  asReturned: Message,
  now: Message,
): boolean {
  if (!evalTray(tree, now, "stay")) return false;
  const unreadChanged =
    asReturned.labels.includes("UNREAD") !== now.labels.includes("UNREAD");
  const starredChanged =
    asReturned.labels.includes("STARRED") !== now.labels.includes("STARRED");
  if (!unreadChanged && !starredChanged) return true;
  if (!evalTray(tree, asReturned, "preview")) return true;
  return evalTray(tree, now, "now");
}

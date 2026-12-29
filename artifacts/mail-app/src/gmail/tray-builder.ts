// The tray editor's rows, and the way from a rule to rows and back.
import {
  formatRuleTerm,
  type RuleNode,
  type TermField,
  type ValueField,
} from "./tray-rule";

export function isValueField(field: TermField): field is ValueField {
  return field === "from" || field === "to" || field === "subject" || field === "label";
}

export type BuilderItem =
  | { key: string; kind: "term"; field: TermField; value: string }
  | { key: string; kind: "group"; op: "and" | "or"; items: BuilderItem[] };

let nextBuilderKey = 0;
export const makeKey = () => `b-${++nextBuilderKey}`;

export function makeEmptyTerm(field: TermField = "from", value = ""): BuilderItem {
  return { key: makeKey(), kind: "term", field, value };
}

export function treeToBuilder(node: RuleNode): BuilderItem {
  if (node.type === "term") {
    return {
      key: makeKey(),
      kind: "term",
      field: node.field,
      value: "value" in node ? node.value : "",
    };
  }
  return {
    key: makeKey(),
    kind: "group",
    op: node.type,
    items: node.items.map(treeToBuilder),
  };
}

/**
 * The rule as it is being written. `formatRuleLine` writes finished rules only.
 * This one also keeps a field without a value yet, such as `from:`.
 */
export function formatBuilderItem(item: BuilderItem): string {
  if (item.kind === "term") {
    if (!isValueField(item.field)) {
      return item.field;
    }
    const trimmed = item.value.trim();
    if (!trimmed) return `${item.field}:`;
    return formatRuleTerm({ type: "term", field: item.field, value: trimmed });
  }
  const sep = item.op === "and" ? " & " : " | ";
  return item.items
    .map((child) => {
      const text = formatBuilderItem(child);
      if (child.kind === "group" && child.op !== item.op && child.items.length > 1) {
        return `(${text})`;
      }
      return text;
    })
    .join(sep);
}

/** Ensures every branch of a top-level OR is normalized cleanly when editing. */
export function simplifyBuilder(item: BuilderItem): BuilderItem {
  if (item.kind === "term") return item;
  const flattened: BuilderItem[] = [];
  for (const child of item.items) {
    const simple = simplifyBuilder(child);
    if (simple.kind === "group" && simple.op === item.op) {
      flattened.push(...simple.items);
    } else {
      flattened.push(simple);
    }
  }
  if (flattened.length === 0) return makeEmptyTerm();
  if (flattened.length === 1) return flattened[0];
  return { ...item, items: flattened };
}

export function updateItemByKey(
  root: BuilderItem,
  targetKey: string,
  updater: (item: BuilderItem) => BuilderItem | null,
): BuilderItem | null {
  if (root.key === targetKey) return updater(root);
  if (root.kind === "term") return root;
  const nextItems: BuilderItem[] = [];
  for (const child of root.items) {
    const updated = updateItemByKey(child, targetKey, updater);
    if (updated) nextItems.push(updated);
  }
  if (!nextItems.length) return null;
  return simplifyBuilder({ ...root, items: nextItems });
}

export function hasEmptyBuilderValue(item: BuilderItem): boolean {
  if (item.kind === "term") {
    return isValueField(item.field) && !item.value.trim();
  }
  return item.items.some(hasEmptyBuilderValue);
}

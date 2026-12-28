// Rank locally: the cursor, next in travel direction, next unread, a second
// step, then a reversal. Warm at most two missing bodies beyond the cursor.
export function predict<T extends { read: boolean; truncated?: boolean }>(
  rows: T[],
  index: number,
  direction: 1 | -1,
) {
  const candidates = new Set<T>();
  const add = (i: number) => {
    if (rows[i]?.truncated) candidates.add(rows[i]);
  };
  add(index);
  const limit = candidates.size + 2;
  add(index + direction);
  for (let distance = 1; distance <= 12; distance++) {
    const i = index + distance * direction;
    if (!rows[i]) break;
    if (!rows[i].read) {
      add(i);
      break;
    }
  }
  add(index + direction * 2);
  add(index - direction);
  return [...candidates].slice(0, limit);
}

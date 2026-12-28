// Keep only the latest prediction, never a backlog of every row crossed on the way.
export function canPredict() {
  const net = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  return (
    navigator.onLine &&
    !document.hidden &&
    !net?.saveData &&
    !net?.effectiveType?.includes("2g")
  );
}
export function createReadQueue<T>(
  fetchBody: (id: T) => Promise<unknown> | undefined,
) {
  const running = new Set<T>();
  let targets: T[] = [];
  let hover: T | undefined;
  let timer: number | undefined;
  function fill() {
    if (!canPredict()) return;
    const wanted = hover === undefined ? targets : [hover, ...targets];
    for (const id of wanted) {
      if (running.size >= 3) break;
      if (running.has(id)) continue;
      const work = fetchBody(id);
      if (!work) continue;
      running.add(id);
      // Consume each prediction once, including failed reads. Only new intent may retry.
      targets = targets.filter((target) => target !== id);
      if (hover === id) hover = undefined;
      const finish = () => {
        running.delete(id);
        if (targets.length || hover !== undefined) {
          window.clearTimeout(timer);
          timer = window.setTimeout(fill, 32);
        }
      };
      void work.then(finish, finish);
    }
  }
  return {
    plan(ids: T[]) {
      targets = ids;
      fill();
    },
    point(id?: T) {
      hover = id;
      if (id !== undefined) fill();
    },
    clear() {
      window.clearTimeout(timer);
      targets = [];
      hover = undefined;
    },
  };
}

import { railConflict } from '../web/corridor/rail-curves.mjs';

export function fairConnections(panel) {
  const { network, points, centre } = panel;
  const lines = new Set(
    network.lines.map(([a, h, b, j]) => (a < b ? [a, h, b, j] : [b, j, a, h])).filter((l) => l[0] < l[2]),
  );
  const junctions = new Map(),
    pins = new Set();
  for (const l of lines)
    for (const key of [
      [l[0], l[1]],
      [l[2], l[3]],
    ].map((p) => p.join())) {
      if (!junctions.has(key)) junctions.set(key, []);
      junctions.get(key).push(l);
    }
  for (const p of [...network.buffers, ...(network.exits ?? [])]) pins.add(p.slice(0, 2).join());
  const stops = points.map((p) => [centre + p.dx, p.y]);
  for (const [x, y] of network.labels) stops.push([x, y + 12]);
  for (const l of lines)
    if (l[1] === l[3] && stops.some(([x, y]) => l[1] === y && l[0] <= x && x <= l[2])) {
      pins.add([l[0], l[1]].join());
      pins.add([l[2], l[3]].join());
    }
  // A labelled exit keeps its level lead. The arrow is separate furniture.
  for (const exit of network.exits ?? []) {
    for (const l of junctions.get(exit.slice(0, 2).join()) ?? []) {
      pins.add([l[0], l[1]].join());
      pins.add([l[2], l[3]].join());
    }
  }
  function continuation(x, y) {
    const k = [x, y].join(),
      ns = junctions.get(k);
    return !pins.has(k) && ns?.length === 2 ? ns : undefined;
  }
  for (const first of [...lines]) {
    if (continuation(first[0], first[1])?.some((l) => l[2] === first[0])) continue;
    const chain = [first];
    for (let l = first; ; ) {
      const next = continuation(l[2], l[3])?.find((e) => e[0] === l[2]);
      if (!next) break;
      chain.push(next);
      l = next;
    }
    for (let i = 0; i < chain.length - 1; i++) {
      // A level road ends the bend. Tiny level fragments inside a diagonal
      // may be removed if the proposed single cubic clears every other road.
      if (chain[i][1] === chain[i][3]) continue;
      let last = i;
      for (let j = i + 1; j < chain.length; j++) {
        const l = chain[j];
        if (l[1] === l[3] && l[2] - l[0] >= 36) {
          const beside = [...lines].some(
            (q) =>
              q[1] === q[3] &&
              q[1] !== l[1] &&
              Math.abs(q[1] - l[1]) < 15 &&
              Math.min(q[2], l[2]) - Math.max(q[0], l[0]) > 0,
          );
          if (!beside) break;
        }
        if (l[1] !== l[3]) last = j;
      }
      for (let j = last; j > i; j--) {
        const start = chain[i],
          end = chain[j],
          curve = [start[0], start[1], end[2], end[3]];
        const span = new Set(chain.slice(i, j + 1));
        if ([...lines].some((l) => !span.has(l) && railConflict(curve, l))) continue;
        for (const l of span) lines.delete(l);
        lines.add(curve);
        i = j;
        break;
      }
    }
  }
  network.lines = [...lines];
}

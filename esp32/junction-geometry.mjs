// Fit a complete, horizontally tangent cubic between the switch endpoints.
// Expanding a cramped turnout moves everything beyond it, including berths
// and platform ends. This retains their minimum separation and rail joins.
export function layoutJunctions(panel) {
  const { network, points, centre, width } = panel;
  const columns = new Set([0, width, centre]);
  const incoming = new Map();
  for (let [a, y, b, z] of network.lines) {
    if (a > b) [a, y, b, z] = [b, z, a, y];
    columns.add(a);
    columns.add(b);
    if (a === b && y !== z) throw Error('Vertical crossover in station layout');
    if (y === z) continue;
    if (!incoming.has(b)) incoming.set(b, []);
    // With linear x and smoothstep y the peak gradient is 1.5 * rise/run.
    incoming.get(b).push([a, Math.max(12, 3 * Math.abs(z - y))]);
  }
  for (const { dx } of points) columns.add(centre + dx);
  for (const [x] of [...network.labels, ...network.buffers]) columns.add(x);
  for (const [a, b] of network.legend) {
    columns.add(a);
    columns.add(b);
  }
  const xMap = new Map();
  let shift = 0;
  for (const x of [...columns].sort((a, b) => a - b)) {
    let at = x + shift;
    for (const [a, run] of incoming.get(x) ?? []) at = Math.max(at, xMap.get(a) + run);
    xMap.set(x, at);
    shift = at - x;
  }
  const map = (x) => xMap.get(x);
  network.lines = network.lines.map(([a, y, b, z]) => [map(a), y, map(b), z]);
  if (network.exits) network.exits = network.exits.map(([x, ...rest]) => [map(x), ...rest]);
  network.buffers = network.buffers.map(([x, y]) => [map(x), y]);
  network.labels = network.labels.map(([x, ...rest]) => [map(x), ...rest]);
  network.legend = network.legend.map(([a, b, ...rest]) => [map(a), map(b), ...rest]);
  panel.points = points.map((p) => ({ ...p, dx: map(centre + p.dx) - map(centre) }));
  panel.width = map(width);
  panel.centre = map(centre);
  return panel;
}

// Native tables contain integer line segments. The browser can draw the
// same cubic exactly from its end points, even after interactive zoom.
export function sampleTurnouts(lines) {
  const segments = [],
    curves = [];
  for (const line of lines) {
    const [a, y, b, z, ink, weight] = line;
    if (ink !== 3 || y === z) {
      segments.push(line);
      continue;
    }
    if (b <= a) throw Error('Crossover lost its forward run when packed');
    const count = Math.min(b - a, Math.max(2, Math.ceil(Math.sqrt(Math.abs(z - y)))));
    curves.push([segments.length, count]);
    let x = a,
      h = y;
    for (let i = 1; i <= count; i++) {
      const t = i / count;
      const nextX = Math.round(a + (b - a) * t);
      const nextY = Math.round(y + (z - y) * t * t * (3 - 2 * t));
      segments.push([x, h, nextX, nextY, ink, weight]);
      x = nextX;
      h = nextY;
    }
  }
  return { segments, curves };
}

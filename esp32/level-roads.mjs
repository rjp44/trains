// A section is a transverse cut through the TPS graph. Each rail occupies a
// distinct ordered position on the cut. Only a shared TPS node can join them.
const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

function laneGroups(cells) {
  const count = cells.length;
  const parent = Array.from({ length: count }, (_, i) => i);
  const below = parent.map(() => new Map()),
    above = parent.map(() => new Map());
  function root(i) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  function order(a, b, gap) {
    if (a === b || (below[a].get(b) ?? 0) >= gap) return;
    below[a].set(b, gap);
    above[b].set(a, gap);
  }
  function reaches(a, b) {
    const seen = new Set([a]),
      queue = [a];
    for (const n of queue)
      for (const v of below[n].keys()) {
        if (v === b) return true;
        if (!seen.has(v)) {
          seen.add(v);
          queue.push(v);
        }
      }
    return false;
  }
  function join(i, j) {
    let a = root(i),
      b = root(j);
    if (a === b || reaches(a, b) || reaches(b, a)) return;
    if (below[a].size + above[a].size < below[b].size + above[b].size) [a, b] = [b, a];
    parent[b] = a;
    for (const [n, gap] of above[b]) {
      below[n].delete(b);
      order(n, a, gap);
    }
    for (const [n, gap] of below[b]) {
      above[n].delete(b);
      order(a, n, gap);
    }
    below[b].clear();
    above[b].clear();
  }
  return { root, order, join, reaches, above, below };
}

// Two independent rails must keep their order between successive cuts.
// A switch begins or ends that constraint. Accumulate the survey order over
// the whole common run so one side-on survey vertex cannot flip a branch.
function orderSections(slices, edgeCells) {
  const parent = [],
    parity = [],
    pairs = new Map();
  function pair(a, b) {
    const sign = a < b ? 0 : 1,
      k = sign ? b + ',' + a : a + ',' + b;
    if (!pairs.has(k)) {
      const i = parent.length;
      pairs.set(k, i);
      parent.push(i);
      parity.push(0);
    }
    return [pairs.get(k), sign];
  }
  function root(i) {
    if (parent[i] !== i) {
      const p = parent[i];
      parent[i] = root(p);
      parity[i] ^= parity[p];
    }
    return parent[i];
  }
  const next = new Map();
  for (const path of edgeCells)
    for (let i = 1; i < path.length; i++) {
      if (!next.has(path[i - 1])) next.set(path[i - 1], []);
      next.get(path[i - 1]).push(path[i]);
    }
  for (const slice of slices)
    for (let i = 0; i < slice.length; i++)
      for (let j = i + 1; j < slice.length; j++) {
        const a = slice[i],
          b = slice[j],
          [p, s] = pair(a, b);
        for (const c of next.get(a) ?? [])
          for (const d of next.get(b) ?? []) {
            if (c === d) continue;
            const [q, t] = pair(c, d),
              r = root(p),
              h = root(q),
              flip = s ^ t ^ parity[p] ^ parity[q];
            if (r !== h) {
              parent[h] = r;
              parity[h] = flip;
            } else if (flip) throw Error('Inconsistent transverse order on a physical track pair');
          }
      }
  const votes = new Map();
  function relation(a, b) {
    const [i, s] = pair(a, b),
      r = root(i);
    return [r, s ^ parity[i]];
  }
  for (const slice of slices)
    for (let i = 0; i < slice.length; i++)
      for (let j = i + 1; j < slice.length; j++) {
        const [r, flip] = relation(slice[i], slice[j]);
        votes.set(r, (votes.get(r) ?? 0) + (flip ? -1 : 1));
      }
  const sign = new Map([...votes].map(([r, v]) => [r, v < 0 ? 1 : 0]));
  const less = (a, b) => {
    const [r, s] = relation(a, b);
    return s === sign.get(r);
  };
  // Most pairs are unanimous. Only a cyclic triplet can require departure
  // from the majority ordering. Resolve those jointly across all its cuts.
  const memo = new Set();
  function reconcile() {
    for (const slice of slices)
      for (let i = 0; i < slice.length; i++)
        for (let j = i + 1; j < slice.length; j++)
          for (let k = j + 1; k < slice.length; k++) {
            const a = slice[i],
              b = slice[j],
              c = slice[k],
              ab = less(a, b);
            if (ab !== less(b, c) || ab !== less(c, a)) continue;
            const options = [relation(a, b)[0], relation(b, c)[0], relation(c, a)[0]].sort(
              (p, q) => Math.abs(votes.get(p)) - Math.abs(votes.get(q)),
            );
            for (const r of options) {
              if (memo.has(r)) continue;
              memo.add(r);
              sign.set(r, 1 - sign.get(r));
              if (reconcile()) return true;
              sign.set(r, 1 - sign.get(r));
              memo.delete(r);
            }
            return false;
          }
    return true;
  }
  if (!reconcile()) throw Error('Physical track order requires an explicit crossing');
  for (const slice of slices) slice.sort((a, b) => (a === b ? 0 : less(a, b) ? -1 : 1));
}

// Draw the same cut-to-cut transition on every participating rail. All
// cubics in that interval then retain the vertical order of both ends.
export function levelRoads(physicalEdges, positions, transverse, preferred, spine, platformWays, pitch = 32) {
  const edges = physicalEdges.map(([u, v]) => (positions[u][0] < positions[v][0] ? [u, v] : [v, u]));
  const xs = [...new Set(Object.values(positions).map((p) => p[0]))].sort((a, b) => a - b);
  const slices = [],
    cells = [],
    nodeCell = new Map(),
    edgeCells = edges.map(() => []);
  for (const x of xs) {
    const slice = [];
    for (const [i, [u, v]] of edges.entries()) {
      const a = positions[u][0],
        b = positions[v][0];
      if (x < a || x > b) continue;
      if (a === b) throw Error('Unordered physical rail ' + u + '/' + v);
      const node = x === a ? u : x === b ? v : null;
      let cell = node && nodeCell.get(node);
      if (cell == null) {
        const f = (x - a) / (b - a);
        const cross = transverse[u] + (transverse[v] - transverse[u]) * f;
        const target = preferred[u] + (preferred[v] - preferred[u]) * f;
        cell = cells.length;
        cells.push({ x, cross, target, node });
        slice.push(cell);
        if (node) nodeCell.set(node, cell);
      }
      edgeCells[i].push(cell);
    }
    slice.sort((a, b) => cells[a].cross - cells[b].cross || a - b);
    slices.push(slice);
  }
  orderSections(slices, edgeCells);
  const groups = laneGroups(cells);
  for (const slice of slices)
    for (let i = 1; i < slice.length; i++) {
      const a = slice[i - 1],
        b = slice[i];
      // Clearance also applies when two survey points project onto one pixel.
      groups.order(a, b, 1);
    }
  const backbone = new Set(spine.slice(1).map((n, i) => [n, spine[i]].sort().join('/')));
  const spans = [];
  for (const [i, cs] of edgeCells.entries()) {
    const [u, v] = edges[i],
      dx = positions[v][0] - positions[u][0],
      dy = Math.abs(transverse[v] - transverse[u]);
    // Prefer the datum rail, then level ways, then longer through movements.
    const priority = backbone.has([u, v].sort().join('/')) ? -2 : dy === 0 ? -1 : dy / dx;
    for (let j = 1; j < cs.length; j++) spans.push([cs[j - 1], cs[j], priority, dx]);
  }
  spans.sort((a, b) => a[2] - b[2] || b[3] - a[3]);
  for (const [a, b] of spans) groups.join(a, b);
  const roots = [...new Set(cells.map((_, i) => groups.root(i)))];
  const targets = new Map(roots.map((r) => [r, []]));
  for (const [i, c] of cells.entries()) targets.get(groups.root(i)).push(c.target);
  const ideal = new Map(roots.map((r) => [r, median(targets.get(r))]));
  const platforms = new Map();
  for (const ns of platformWays) {
    const nodes = ns.toSorted((a, b) => positions[a][0] - positions[b][0]);
    const n = nodes[Math.floor(nodes.length / 2)];
    platforms.set(groups.root(nodeCell.get(n)), median(ns.map((v) => preferred[v])));
  }
  const ports = new Map();
  for (const [n, i] of nodeCell)
    if (n.startsWith('seam:')) {
      const r = groups.root(i);
      if (!ports.has(r)) ports.set(r, []);
      ports.get(r).push(preferred[n]);
    }
  for (const [r, ys] of ports) ideal.set(r, median(ys));
  const parallel = new Map();
  let previous = new Set();
  for (const [si, slice] of slices.entries()) {
    const here = new Set();
    for (let i = 1; i < slice.length; i++) {
      const a = groups.root(slice[i - 1]),
        b = groups.root(slice[i]),
        key = a + '/' + b;
      here.add(key);
      if (previous.has(key)) parallel.set(key, (parallel.get(key) ?? 0) + xs[si] - xs[si - 1]);
    }
    previous = here;
  }
  for (const [r, h] of platforms) ideal.set(r, h);
  const orderedPlatforms = [...platforms].sort((a, b) => a[1] - b[1]);
  for (const [i, [r, h]] of orderedPlatforms.entries())
    for (const [n, next] of orderedPlatforms.slice(i + 1)) {
      if (next - h >= 24 && groups.reaches(r, n)) groups.order(r, n, 24);
    }
  const gaps = [];
  for (const r of roots)
    for (const n of groups.below[r].keys()) {
      const run = parallel.get(r + '/' + n) ?? 0;
      const wanted = Math.max(run >= 8 ? 25 : 5, Math.min(pitch, ideal.get(n) - ideal.get(r)));
      const base = platforms.has(r) && platforms.has(n) && platforms.get(n) - platforms.get(r) >= 24 ? 24 : 3;
      gaps.push({ r, n, wanted, run, base });
      groups.below[r].set(n, base);
      groups.above[n].set(r, base);
    }
  const order = [],
    visited = new Set();
  function visit(r) {
    if (visited.has(r)) return;
    visited.add(r);
    for (const n of groups.above[r].keys()) visit(n);
    order.push(r);
  }
  roots.forEach(visit);
  const y = new Map(),
    headroom = new Map();
  function lower(r, h) {
    if (h <= (y.get(r) ?? -Infinity)) return;
    y.set(r, h);
    for (const [n, g] of groups.below[r]) lower(n, h + g);
  }
  function upper(r, h) {
    if (h >= (headroom.get(r) ?? Infinity)) return;
    headroom.set(r, h);
    for (const [n, g] of groups.above[r]) upper(n, h - g);
  }
  function pin(r) {
    const h = Math.max(y.get(r), Math.min(headroom.get(r), ideal.get(r)));
    lower(r, h);
    upper(r, h);
  }
  order.forEach((r) => lower(r, 46));
  order.toReversed().forEach((r) => upper(r, 528));
  const datum = groups.root(nodeCell.get(spine[0]));
  const important = roots.toSorted(
    (a, b) =>
      Number(b === datum) - Number(a === datum) ||
      Number(ports.has(b)) - Number(ports.has(a)) ||
      targets.get(b).length - targets.get(a).length,
  );
  // First pin the running roads shared with adjacent panels. Give every
  // other road as much clearance as fits between those fixed boundaries.
  for (const r of important) if (ports.has(r) && !platforms.has(r)) pin(r);
  for (const r of platforms.keys()) pin(r);
  important.filter((r) => ports.has(r) || r === datum).forEach(pin);
  gaps.sort((a, b) => b.run - a.run);
  for (let step = 4; step <= pitch; step++)
    for (const { r, n, wanted, base } of gaps) {
      if (step <= base || step > wanted || step > headroom.get(n) - y.get(r)) continue;
      groups.below[r].set(n, step);
      groups.above[n].set(r, step);
      lower(n, y.get(r) + step);
      upper(r, headroom.get(n) - step);
    }
  important.forEach(pin);
  const ordinate = (i) => Math.round(y.get(groups.root(i)));
  for (const [n, i] of nodeCell) positions[n][1] = ordinate(i);
  const rails = [];
  for (const cs of edgeCells) {
    let start = cs[0],
      last = cs[0];
    for (const end of cs.slice(1)) {
      if (ordinate(last) !== ordinate(end)) {
        if (start !== last) rails.push([cells[start].x, ordinate(start), cells[last].x, ordinate(last)]);
        rails.push([cells[last].x, ordinate(last), cells[end].x, ordinate(end)]);
        start = end;
      }
      last = end;
    }
    if (start !== last) rails.push([cells[start].x, ordinate(start), cells[last].x, ordinate(last)]);
  }
  return rails;
}

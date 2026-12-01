// Project physical TPS node IDs once. An edge never acquires a connection
// merely because it crosses another edge at the same screen coordinates.
import { mainY } from './station-approaches.mjs';

export function interpolate(value, stops) {
  const i = stops.findIndex(([limit]) => value <= limit);
  if (i === 0) return stops[0][1];
  if (i < 0) return stops.at(-1)[1];
  const [x, y] = stops[i - 1],
    [nextX, nextY] = stops[i];
  return y + ((value - x) * (nextY - y)) / (nextX - x);
}

// Trace by physical node identity. An incidental crossing in the drawing is
// never a junction. Survey vertices remain available for locating a berth.
export function trackChains(network) {
  const adjacent = new Map(Object.keys(network.nodes).map((id) => [id, []]));
  for (const [a, b] of network.edges) {
    adjacent.get(a).push(b);
    adjacent.get(b).push(a);
  }
  const seen = new Set(),
    chains = [];
  for (const [first, neighbours] of adjacent) {
    if (neighbours.length === 2) continue;
    for (const next of neighbours) {
      const path = [first];
      let a = first,
        b = next;
      for (;;) {
        const key = a < b ? a + '/' + b : b + '/' + a;
        if (seen.has(key)) break;
        seen.add(key);
        path.push(b);
        const onward = adjacent.get(b);
        if (onward.length !== 2) break;
        [a, b] = [b, onward.find((n) => n !== a)];
      }
      if (path.length > 1) chains.push(path);
    }
  }
  if (seen.size !== network.edges.length) throw Error('Untraced TPS rail');
  return chains;
}

// Order a whole route between consecutive switches before rounding any pixel.
// At side-on junctions the TPS sheet gives several switches the same mileage.
// Set their progress from their neighbours using the lengths of the actual
// connecting tracks, then spread intermediate nodes in physical travel order.
export function orderTrackNodes(chains, raw, positions, projectX, width, centre) {
  const graph = new Map(),
    lengths = new Map();
  const s = new Map();
  for (const path of chains) {
    const along = [0];
    for (let i = 1; i < path.length; i++) {
      const [a, b] = raw[path[i - 1]],
        [c, d] = raw[path[i]];
      along.push(along[i - 1] + Math.max(0.01, Math.hypot(c - a, d - b)));
    }
    lengths.set(path, along);
    const first = path[0],
      last = path.at(-1);
    for (const [n, v] of [
      [first, last],
      [last, first],
    ]) {
      if (!graph.has(n)) graph.set(n, []);
      graph.get(n).push([v, 1 / along.at(-1)]);
      s.set(n, raw[n][0]);
    }
  }
  const free = [...graph].filter(
    ([n, neighbours]) =>
      neighbours.length > 1 &&
      !(neighbours.some(([v]) => s.get(v) < s.get(n)) && neighbours.some(([v]) => s.get(v) > s.get(n))),
  );
  for (let pass = 0; free.length && pass < 500; pass++) {
    let change = 0;
    for (const [n, neighbours] of free) {
      let total = 0,
        weights = 0;
      for (const [v, w] of neighbours) {
        total += w * s.get(v);
        weights += w;
      }
      const next = total / weights;
      change = Math.max(change, Math.abs(next - s.get(n)));
      s.set(n, next);
    }
    if (change < 1e-8) break;
  }
  for (const path of chains) {
    const a = path[0],
      b = path.at(-1),
      start = s.get(a),
      end = s.get(b);
    const along = lengths.get(path),
      total = along.at(-1);
    if (Math.abs(end - start) < 1e-7) throw Error('Cannot order TPS rail ' + a + '/' + b);
    const extent = raw[b][0] - raw[a][0];
    const forward =
      extent !== 0 && path.slice(1).every((n, i) => (raw[n][0] - raw[path[i]][0]) * Math.sign(extent) >= 0);
    for (let i = 1; i < path.length - 1; i++) {
      const n = path[i];
      // Distance along the rail also orders side-on or locally folded survey geometry.
      const fraction = forward
        ? (0.9 * (raw[n][0] - raw[a][0])) / extent + (0.1 * along[i]) / total
        : along[i] / total;
      s.set(n, start + (end - start) * fraction);
    }
  }
  const columns = new Set([0, centre, width]);
  for (const [n, at] of s) {
    positions[n][0] = projectX(at);
    columns.add(positions[n][0]);
  }
  // Preserve strict ordering when several short source edges share a pixel.
  const mapped = new Map();
  let previous = -1;
  for (const x of [...columns].sort((a, b) => a - b)) {
    previous = Math.max(Math.round(x), previous + 1);
    mapped.set(x, previous);
  }
  for (const xy of Object.values(positions)) xy[0] = mapped.get(xy[0]);
  return (x) => mapped.get(x);
}

export function drawChains(chains, positions, anchors, occupied) {
  const lines = [];
  for (const path of chains) {
    const direction = Math.sign(positions[path.at(-1)][0] - positions[path[0]][0]);
    const fixed = new Set([0, path.length - 1]);
    for (let i = 0; i < path.length; i++) {
      const n = path[i];
      const adjacent = [i - 1, i + 1].filter((j) => j >= 0 && j < path.length);
      const level = adjacent.filter((j) => positions[path[j]][1] === positions[n][1]);
      if (occupied.has(n) || (anchors.has(n) && level.length)) fixed.add(i);
      if (!occupied.has(n)) continue;
      for (const j of level) fixed.add(j);
    }
    const stops = [...fixed].sort((a, b) => a - b);
    let previous = positions[path[0]];
    for (const index of stops.slice(1)) {
      const next = positions[path[index]];
      if (direction * (next[0] - previous[0]) <= 0) throw Error('TPS rail loses forward travel at ' + path[index]);
      lines.push([...previous, ...next]);
      previous = next;
    }
  }
  return lines;
}

// The drawing decisions for Preston. nety increases from Fylde Jn towards
// Leyland. Reserve extra width along the platforms for the four-character TDs.
export function prestonScene(station, topology) {
  const net = topology.network;
  const cols = [
    [-4865, 66],
    [-4809, 270],
    [-4803, 310],
    [-4773, 700],
    [-4765, 738],
    [-4730, 880],
    [-4680, 1000],
    [-4612, 1120],
  ];
  const tracks = topology.tracks.filter((t) => t.name.startsWith('U-'));
  const cross = (t) => t.coordinates[0][0];
  tracks.sort((a, b) => cross(a) - cross(b));
  const lanes = tracks.map((t, i) => [cross(t), 140 + i * 32]);
  const southLanes = Object.entries(net.south)
    .map(([id, road]) => [net.nodes[id][0], mainY[road]])
    .sort((a, b) => a[0] - b[0]);
  function project([x, y]) {
    const blend = Math.min(1, Math.max(0, (y + 4645) / 33));
    return [
      Math.round(interpolate(y, cols)),
      Math.round((1 - blend) * interpolate(x, lanes) + blend * interpolate(x, southLanes)),
    ];
  }
  const positions = Object.fromEntries(Object.entries(net.nodes).map(([id, xy]) => [id, project(xy)]));
  const chains = trackChains(net);
  const raw = Object.fromEntries(Object.entries(net.nodes).map(([n, [x, y]]) => [n, [y, x]]));
  const column = orderTrackNodes(chains, raw, positions, (s) => interpolate(s, cols), cols.at(-1)[1], 504);
  const width = column(cols.at(-1)[1]),
    centre = column(504);
  const anchors = new Set(tracks.flatMap((t) => t.points)),
    occupied = new Set(),
    leads = [];
  const legend = [],
    labels = [],
    buffers = [],
    points = [];

  for (const [id, name] of Object.entries(net.north)) {
    const [x, y] = positions[id];
    leads.push([0, y, x, y]);
    legend.push([0, x, y, name]);
  }
  for (const id of Object.keys(net.buffers)) buffers.push(positions[id]);
  const names = { RES: 'Parcels', DGL: 'Down goods', UGL: 'Up goods', GL: 'P7 · goods loop' };
  const stationBerths = new Set();
  const number = (b) => Number(b.id.slice(-3));
  // SMART groups 109/111 under the adjacent platform numbers. The end nodes
  // of PN109 and PN111 belong to the TPS ways for 3C and 4C respectively.
  function berthRoad(b) {
    const signal = net.signals[number(b)];
    for (const road of ['3C', '4C'])
      if (signal && tracks.find((t) => t.name === 'U-' + road).points.includes(signal)) return road;
    if (b.platform === '7') return 'GL';
    return b.platform;
  }
  for (const t of tracks) {
    const road = t.name.slice(2);
    const name = names[road] ?? 'P' + road;
    const coords = t.points.map((id) => positions[id]).filter(Boolean);
    if (coords.length < 2) throw Error('Missing Preston road ' + road);
    const xs = coords.map(([x]) => x);
    const lo = Math.min(...xs),
      hi = Math.max(...xs),
      y = coords[0][1];
    const bay = road === '3C' || road === '4C';
    const nameX = bay ? lo - 24 : centre;
    labels.push([nameX, y - 12, Math.max(32, name.length * 7 + 8), name]);
    legend.push([lo, hi, y, name]);
    const berths = station.berths.filter((b) => berthRoad(b) === road);
    // PX0125–0134 face north and PX0106–0115 face south. Separate their
    // associated X descriptions along the same road to keep badges readable.
    berths.sort((a, b) => number(b) - number(a) || a.id.localeCompare(b.id));
    for (const b of berths) stationBerths.add(b.id);
    berths.forEach((berth, i) =>
      points.push({ berth, y, dx: Math.round(lo + ((i + 0.5) / berths.length) * (hi - lo)) - centre }),
    );
  }
  // Exact numeric PX berths can be matched to the local PN signal number.
  // Letter-prefixed report addresses do not establish a physical location.
  for (const berth of station.berths) {
    if (stationBerths.has(berth.id) || !/^PX0\d{3}$/.test(berth.id)) continue;
    const xy = positions[net.signals[number(berth)]];
    if (xy) {
      anchors.add(net.signals[number(berth)]);
      occupied.add(net.signals[number(berth)]);
      points.push({ berth, dx: xy[0] - centre, y: xy[1] });
    }
  }
  const lines = [...drawChains(chains, positions, anchors, occupied), ...leads];
  labels.push(
    [80, 104, 110, 'Fylde Junction'],
    [820, 104, 145, 'Preston South Jn'],
    [width - 44, 104, 106, 'Skew Bridge'],
  );
  return { width, centre, points, network: { lines, labels, buffers, legend } };
}

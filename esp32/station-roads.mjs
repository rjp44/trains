// Physical station and open-line panels for the two WCML routes.
import layouts from './tps-station-plans.json' with { type: 'json' };
import { prestonScene, trackChains, orderTrackNodes, interpolate } from './connected-station.mjs';
import { fairConnections } from './schematic-curves.mjs';
import { levelRoads } from './level-roads.mjs';
import { layoutJunctions } from './junction-geometry.mjs';
import { stationApproaches, mainY } from './station-approaches.mjs';

const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const pitch = 32,
  centreY = 300;
const names = {
  DS: 'Down slow',
  US: 'Up slow',
  DF: 'Down fast',
  UF: 'Up fast',
  DH: 'Down Helsby',
  UH: 'Up Helsby',
  UFL: 'Up fast',
  DFL: 'Down fast',
  BAY: 'Bay',
  UG: 'Up goods',
  UDG: 'Goods',
  UDL: 'Goods loop',
  LHS: 'Loco holding',
  UGL: 'Up goods loop',
  '1SG': 'Siding 1',
  '2SG': 'Siding 2',
  '3SG': 'Siding 3',
};
const platformAliases = {
  HARTFD: { 1: 'U-UM', 2: 'D-DM' },
  WNSFD: { 1: 'U-UF', 2: 'D-DF' },
  STECHFD: { 1: 'D-ML', 2: 'U-ML', 3: 'U-UGJ' },
  ACBG: { 1: 'U-US', 2: 'U-UF', 3: 'D-DM' },
  GALTILL: { 3: 'D-ML', 4: 'U-ML' },
};
const signalAreas = {
  PX: ['PN'],
  WA: ['WN'],
  WD: ['WD'],
  CE: ['CE'],
  WO: ['WS', 'BW', 'SB', 'PC'],
  R3: ['LS', 'SC', 'WS'],
  SV: ['BW'],
  NS: ['BM', 'BW', 'BB', 'WP'],
  PJ: ['CB', 'SB', 'WP'],
};
const roadOverrides = {
  NS5114: '4C',
  NS6211: '11',
  NS7321: '1SG',
  NS8241: '1SG',
  NS7322: '2SG',
  NS8442: '2SG',
  NS7323: '3SG',
  NS8843: '3SG',
  CE0153: 'DFL',
  CE0124: 'DFL',
  CE0155: 'UFL',
  CE0126: 'UFL',
  R33584: 'UFL',
};
const signalOverrides = { CE0535: '535', CE0537: '537', CE0531: '531' };

function signalNode(berth, net) {
  const named = net.signals[berth.signal] ?? net.signals[signalOverrides[berth.id]];
  if (named) return named;
  if (!/^..\d{4}$/.test(berth.id)) return;
  const n = Number(berth.id.slice(2));
  const hits = new Set(
    (signalAreas[berth.id.slice(0, 2)] ?? []).map((area) => net.signals[area + n]).filter(Boolean),
  );
  if (hits.size === 1) return [...hits][0];
}
// A SMART reporting point can own a signal just across the chosen panel cut.
// Move its drawing position; the original station still owns its register row.
export function locateBerths(stations) {
  const result = stations.map((station) => ({ ...station, berths: [] }));
  stations.forEach((station, i) => {
    for (const berth of station.berths) {
      let owner = i;
      const net = layouts.stations[station.id];
      if (station.id !== 'PRST' && net && !berth.platform && !roadOverrides[berth.id] && !signalNode(berth, net)) {
        const matches = [i - 1, i + 1].filter((j) => {
          const adjacent = layouts.stations[stations[j]?.id];
          return adjacent && stations[j].id !== 'PRST' && signalNode(berth, adjacent);
        });
        if (matches.length === 1) owner = matches[0];
      }
      result[owner].berths.push(berth);
    }
  });
  return result;
}
function seamLevels(roads) {
  return Object.fromEntries(roads.map((r, i) => [r, centreY + (i - roads.indexOf('DF')) * pitch]));
}
function roadRows(net) {
  const rows = new Map();
  for (const [way, [, nodes]] of Object.entries(net.tracks)) {
    const key = way.replace(/^[DU]-/, '');
    if (/^\d+[AMB]$/.test(key)) continue;
    if (!rows.has(key)) rows.set(key, new Set());
    for (const n of nodes) rows.get(key).add(n);
  }
  return rows;
}

function projectNetwork(net, rows) {
  const spine = new Map(net.spine.map((id) => net.nodes[id]));
  const datum = [...spine].sort((a, b) => a[0] - b[0]);
  const distance = (n) => net.nodes[n][0];
  const offset = (n) => net.nodes[n][1] - interpolate(distance(n), datum);
  const roadNodes = [...rows.values()].flatMap((ns) => [...ns]);
  const stationAt = median(roadNodes.map(distance));
  const central = [...rows].filter(([key]) => /^\d+$|^\d+SG$|^4C$|^(DFL|UFL|LHS|BAY|UDL|UDG|UGL|UG)$/.test(key));
  const values = [...new Set(central.map(([, ns]) => Math.round(median([...ns].map(offset)))))].sort(
    (a, b) => a - b,
  );
  // Reference-track curvature can contribute a one-unit survey difference.
  const lanes = values.filter((v, i) => !i || v - values[i - 1] >= 3);
  const leftLevels = seamLevels(net.leftOrder),
    rightLevels = seamLevels(net.rightOrder);
  const offsets = Object.keys(net.nodes).map(offset);
  const low = Math.min(...offsets),
    high = Math.max(...offsets);
  const origin = lanes.length >= 3 ? lanes.reduce((i, v, j) => (Math.abs(v) < Math.abs(lanes[i]) ? j : i), 0) : 0;
  const rowBase = clamp(centreY - origin * pitch, 52, 532 - (lanes.length - 1) * pitch);
  const centreLevels =
    lanes.length >= 3
      ? lanes.map((v, i) => [v, rowBase + i * pitch])
      : [
          [0, centreY],
          [12, centreY + pitch],
        ];
  const [lowRoad, top] = centreLevels[0],
    [highRoad, bottom] = centreLevels.at(-1);
  if (low < lowRoad) centreLevels.unshift([low, Math.max(52, top - ((lowRoad - low) * pitch) / 12)]);
  if (high > highRoad) centreLevels.push([high, Math.min(532, bottom + ((high - highRoad) * pitch) / 12)]);
  const first = Math.min(...Object.keys(net.left).map(distance)),
    last = Math.max(...Object.keys(net.right).map(distance));
  const platformS = central.flatMap(([, ns]) => [...ns].map(distance));
  const innerA = Math.max(first + 1, Math.min(stationAt - 8, ...platformS));
  const innerB = Math.min(last - 1, Math.max(stationAt + 8, ...platformS));
  const baseWidth = Math.max(290, Math.min(1560, 230 + net.edges.length * 2.5));
  const xStops = [
    [first, 0],
    [innerA, baseWidth * 0.26],
    [innerB, baseWidth * 0.72],
    [last, baseWidth],
  ];
  const longitudinal = Object.values(net.nodes).map(([s]) => s);
  const lo = Math.min(...longitudinal),
    hi = Math.max(...longitudinal);
  const stops = xStops.map(([s, x]) => [s, x + 20]);
  if (lo < first) stops.unshift([lo, 6]);
  if (hi > last) stops.push([hi, baseWidth + 34]);
  const projectX = (s) => interpolate(s, stops);
  const positions = {};
  for (const n of Object.keys(net.nodes)) {
    const s = distance(n),
      d = offset(n);
    const x = projectX(s);
    let y = interpolate(d, centreLevels);
    // Snap survey noise on a nominally level running line to its road.
    for (const [, level] of centreLevels)
      if (Math.abs(y - level) < 2) {
        y = level;
        break;
      }
    positions[n] = [Math.round(x), Math.round(y)];
  }
  return {
    positions,
    projectX,
    transverse: Object.fromEntries(Object.keys(positions).map((n) => [n, offset(n)])),
    centre: Math.round(projectX(stationAt)),
    width: 40 + Math.round(baseWidth),
    leftLevels,
    rightLevels,
  };
}
function physicalScene(station, net) {
  const rows = roadRows(net);
  const projected = projectNetwork(net, rows);
  const { positions, leftLevels, rightLevels } = projected;
  const chains = trackChains(net);
  const spread = orderTrackNodes(
    chains,
    net.nodes,
    positions,
    projected.projectX,
    projected.width,
    projected.centre,
  );
  const centre = spread(projected.centre),
    width = spread(projected.width);
  const transverse = projected.transverse;
  const preferred = Object.fromEntries(Object.entries(positions).map(([n, p]) => [n, p[1]]));
  const edges = net.edges.slice(),
    leftPorts = [],
    rightPorts = [];
  for (const [ports, levels, left] of [
    [net.left, leftLevels, true],
    [net.right, rightLevels, false],
  ]) {
    for (const [n, road] of Object.entries(ports)) {
      const end = 'seam:' + n;
      positions[end] = [left ? 3 : width - 3, 0];
      transverse[end] = transverse[n];
      preferred[end] = levels[road];
      edges.push([n, end]);
      (left ? leftPorts : rightPorts).push([end, levels[road]]);
    }
  }
  const platformWays = [...rows]
    .filter(([r]) => /^\d+(SG|C)?$|^(DFL|UFL|UGL|UDL|UDG|BAY|UG|LHS)$/.test(r))
    .map(([, ns]) => [...ns]);
  let lines = levelRoads(edges, positions, transverse, preferred, net.spine, platformWays);
  for (const [ports, left] of [
    [leftPorts, true],
    [rightPorts, false],
  ])
    for (const [n, h] of ports) {
      lines.push([left ? 0 : width, h, ...positions[n]]);
    }
  const groups = new Map(),
    labels = [];
  function at(x, y, berth) {
    const key = x + ',' + y;
    if (!groups.has(key)) groups.set(key, { x, y, berths: [] });
    groups.get(key).berths.push(berth);
  }
  const byRoad = new Map(),
    fallback = [];
  const approaches = stationApproaches(station.id);
  for (const berth of station.berths) {
    const node = signalNode(berth, net);
    let road = roadOverrides[berth.id] ?? berth.platform;
    if (road && !rows.has(road)) {
      const alias = platformAliases[station.id]?.[road];
      const way = alias || (berth.direction === 'up' ? 'U-ML' : berth.direction === 'down' ? 'D-ML' : '');
      if (net.tracks[way]) road = way;
    }
    if (road && (rows.has(road) || net.tracks[road])) {
      if (!byRoad.has(road)) byRoad.set(road, []);
      byRoad.get(road).push({ berth, node });
    } else if (node) {
      at(...positions[node], berth);
    } else {
      fallback.push(berth);
    }
  }
  // Explicitly identified approach descriptions remain on their actual road
  // when the berth address differs from the signal name in the TPS archive.
  for (const berth of fallback) {
    for (const [side, zone] of Object.entries(approaches)) {
      const entry = side === 'before',
        ports = entry ? net.left : net.right;
      const road = Object.entries(zone.main ?? {}).find(([, ids]) => ids.includes(berth.id))?.[0];
      const n = Object.keys(ports).find((n) => ports[n] === road);
      if (n) {
        const [x, y] = positions[n];
        at(x + (entry ? 2 : -2), y, berth);
      }
      for (const [title, ids] of zone.branches ?? [])
        if (ids.includes(berth.id)) {
          const alias = {
            'From Aston': 'From Aston',
            'To Aston': 'To Aston',
            'Five Ways · in': 'Five Ways · Up',
            'Five Ways · out': 'Five Ways · Down',
            'Shed 1': 'Carriage shed 1',
            'Shed 2': 'Carriage shed 2',
            'Derby line': berth.direction === 'down' ? 'Down Derby' : 'Up Derby',
          };
          const node = Object.keys(net.exits).find((n) => net.exits[n] === (alias[title] ?? title));
          if (node) at(...positions[node], berth);
        }
    }
  }
  const roadAnchors = [];
  for (const key of new Set([...rows.keys(), ...byRoad.keys()])) {
    const records = byRoad.get(key) ?? [];
    if (!records.length && !/^\d+(?:SG|C)?$|^(DFL|UFL|LHS|BAY|UDL|UDG|UGL|UG)$/.test(key)) continue;
    const ns = [...(rows.get(key) ?? net.tracks[key][1])];
    const roadName = /^\d+C?$/.test(key)
      ? 'P' + key
      : (names[key] ?? (records[0]?.berth.platform ? 'P' + records[0].berth.platform : key));
    roadAnchors.push({ key, ns, records, roadName });
  }
  for (const { ns, records, roadName } of roadAnchors) {
    // Prefer one long, level portion of a named way. Platforms 7/10 and
    // 8/9 at Crewe legitimately reuse the same ordinate on opposite sides.
    const pts = ns.map((n) => positions[n]);
    const set = new Set(pts.map((p) => p.join()));
    const segments = lines.filter(
      ([a, y, b, z]) => y === z && Math.abs(a - b) >= 2 && set.has([a, y].join()) && set.has([b, z].join()),
    );
    const ideal = centre;
    const best = segments.sort(
      ([a, , b], [c, , d]) =>
        Math.abs(ideal - clamp(ideal, Math.min(a, b), Math.max(a, b))) -
        Math.abs(ideal - clamp(ideal, Math.min(c, d), Math.max(c, d))),
    )[0];
    const [x, y] = best
      ? [Math.round(clamp(ideal, Math.min(best[0], best[2]) + 1, Math.max(best[0], best[2]) - 1)), best[1]]
      : pts.reduce((p, q) => (Math.abs(q[0] - ideal) < Math.abs(p[0] - ideal) ? q : p));
    records.sort(
      (a, b) =>
        (positions[a.node]?.[0] ?? x) - (positions[b.node]?.[0] ?? x) || a.berth.id.localeCompare(b.berth.id),
    );
    for (const { berth } of records) at(x, y, berth);
    labels.push([x, y - 12, Math.max(32, roadName.length * 7 + 7), roadName]);
  }
  const roadLabels = labels.slice();
  const buffers = net.buffers.map((n) => positions[n]);
  for (const [node, title] of Object.entries(net.exits)) {
    const [x, y] = positions[node];
    labels.push([x, y - 12, Math.max(46, title.length * 7 + 8), title]);
  }
  const exits = Object.keys(net.exits).map((n) => positions[n]);
  const packed = berthColumns(lines, [...groups.values()], exits);
  lines = packed.lines;
  const map = packed.project;
  const legend = roadLabels.map(([x, y, , title]) => [map(x), map(x), y + 12, title]);
  for (const [ports, levels, before] of [
    [net.left, leftLevels, true],
    [net.right, rightLevels, false],
  ]) {
    for (const road of Object.values(ports)) {
      const y = levels[road];
      const name =
        (road === 'DF' || road === 'UF') && !('DS' in levels) && !('US' in levels)
          ? road === 'DF'
            ? 'Down main'
            : 'Up main'
          : names[road];
      legend.push(before ? [0, map(1), y, name] : [map(width - 1), map(width), y, name]);
    }
  }
  return {
    width: map(width),
    centre: map(centre),
    points: packed.points.map((p) => ({ ...p, dx: p.x - map(centre) })),
    leftLevels,
    rightLevels,
    network: {
      lines,
      exits: Object.keys(net.exits).map((n) => [map(positions[n][0]), positions[n][1], net.exits[n]]),
      labels: labels.map(([x, ...l]) => [map(x), ...l]),
      buffers: buffers.map(([x, y]) => [map(x), y]),
      legend,
    },
  };
}

// Widen occupied columns across the diagram, giving level track to the
// berth's own road and carrying every other rail across the added space.
export function berthColumns(lines, groups, exits = []) {
  const slots = new Map();
  for (const g of groups) {
    const span = Math.max(10, (g.berths.length - 1) * 68 + 12);
    slots.set(g.x, Math.max(slots.get(g.x) ?? 0, span));
  }
  for (const [x] of exits) slots.set(x, Math.max(slots.get(x) ?? 0, 56));
  const columns = [...slots.keys()].sort((a, b) => a - b);
  const before = (x) => x + columns.reduce((sum, c) => sum + (c < x ? slots.get(c) : 0), 0);
  const after = (x) => before(x) + (slots.get(x) ?? 0);
  const project = (x) => Math.round((before(x) + after(x)) / 2);
  const occupied = new Set(groups.map((g) => [g.x, g.y].join()));
  for (const xy of exits) occupied.add(xy.join());
  const out = [];
  for (let [a, y, b, z] of lines) {
    if (a > b) [a, y, b, z] = [b, z, a, y];
    // Extend only the road that owns the berth at this endpoint. A crossover
    // passing a berth on another track stays a single span between its points.
    let first = project(a),
      last = project(b);
    if (y !== z && occupied.has([a, y].join())) {
      out.push([first, y, after(a), y]);
      first = after(a);
    }
    if (y !== z && occupied.has([b, z].join())) {
      out.push([before(b), z, last, z]);
      last = before(b);
    }
    out.push([first, y, last, z]);
  }
  const points = groups.flatMap((g) =>
    g.berths.map((berth, i) => ({
      berth,
      y: g.y,
      x: project(g.x) + Math.round((i - (g.berths.length - 1) / 2) * 68),
    })),
  );
  return { points, project, lines: out };
}

export function platformScene(station) {
  if (station.id === 'PRST') {
    const scene = prestonScene(station, layouts.stations.PRST);
    scene.rightLevels = mainY;
    return finish(scene);
  }
  const net = layouts.stations[station.id];
  if (!net) throw Error('Missing track panel for ' + station.id);
  return finish(physicalScene(station, net));
}

function finish(panel) {
  layoutJunctions(panel);
  fairConnections(panel);
  const net = panel.network;
  const byLevel = new Map();
  for (const [a, y, b, z] of net.lines) {
    if (y !== z || a === b) continue;
    if (!byLevel.has(y)) byLevel.set(y, []);
    byLevel.get(y).push([Math.min(a, b), Math.max(a, b)]);
  }
  // A name stays in the scrolling margin for the entire continuous level
  // rail bearing its platform, branch or boundary identifier.
  const ranges = [];
  for (const [y, parts] of byLevel) {
    const runs = [];
    for (const [a, b] of parts.sort((p, q) => p[0] - q[0])) {
      const prev = runs.at(-1);
      if (prev && a <= prev[1]) prev[1] = Math.max(prev[1], b);
      else runs.push([a, b]);
    }
    for (const [a, b] of runs) {
      const seeds = net.legend
        .filter(([x, z, h]) => h === y && x <= b && z >= a)
        .map(([x, z, , name]) => [clamp((x + z) / 2, a, b), name])
        .sort((p, q) => p[0] - q[0]);
      let from = a;
      seeds.forEach(([, name], i) => {
        const to = i + 1 < seeds.length ? Math.round((seeds[i][0] + seeds[i + 1][0]) / 2) : b;
        if (from < to) ranges.push([from, to, y, name]);
        from = to;
      });
    }
  }
  net.legend = ranges;
  const exits = new Map((net.exits ?? []).map(([x, y, name]) => [[x, y, name].join(), [x, y]]));
  // A named road and its exit can occupy exactly the same label position.
  net.labels = [...new Map(net.labels.map(label => [[label[0], label[1], label[3]].join(), label])).values()];
  const placed = [];
  for (const l of net.labels) {
    const exit = exits.get([l[0], l[1] + 12, l[3]].join());
    if (exit) {
      const [x, y] = exit;
      const edge = net.lines.find(([a, h, b, j]) => (a === x && h === y) || (b === x && j === y));
      const neighbour = edge[0] === x && edge[1] === y ? edge[2] : edge[0];
      const sign = neighbour < x ? 1 : -1;
      net.arrows ??= [];
      net.arrows.push([x, y, sign]);
      l[0] = clamp(x - sign * (l[2] / 2 + 6), l[2] / 2 + 3, panel.width - l[2] / 2 - 3);
      while (placed.some((p) => Math.abs(l[0] - p[0]) < (l[2] + p[2]) / 2 + 5 && Math.abs(l[1] - p[1]) < 18)) {
        l[0] -= sign * (l[2] + 8);
        if (l[0] < l[2] / 2 || l[0] > panel.width - l[2] / 2) {
          l[0] = clamp(x, l[2] / 2 + 3, panel.width - l[2] / 2 - 3);
          l[1] += 18;
        }
      }
      l[0] = Math.round(l[0]);
    }
    placed.push(l);
  }
  return panel;
}

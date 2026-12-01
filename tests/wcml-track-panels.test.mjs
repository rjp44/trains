import assert from 'node:assert/strict';
import test from 'node:test';
import network from '../esp32/tps-station-plans.json' with { type: 'json' };
import north from '../apps/preston-crewe/data/corridor.json' with { type: 'json' };
import south from '../apps/crewe-birmingham/data/corridor.json' with { type: 'json' };
import { railConflict, turnoutPaths } from '../web/corridor/rail-curves.mjs';
import { berthColumns, locateBerths, platformScene } from '../esp32/station-roads.mjs';
import { drawChains, orderTrackNodes, trackChains } from '../esp32/connected-station.mjs';

test('a crossover passes unrelated berth columns as one span, even with a folded survey trace', () => {
  const nodes = { a: [10, 40], b: [18, 52], c: [14, 47], d: [35, 72] };
  const chains = trackChains({
    nodes,
    edges: [
      ['a', 'b'],
      ['c', 'b'],
      ['c', 'd'],
    ],
  });
  const positions = structuredClone(nodes);
  orderTrackNodes(chains, nodes, positions, (x) => x, 50, 25);
  const columns = chains[0].map((n) => positions[n][0]);
  assert.ok(columns.every((x, i) => i === 0 || x > columns[i - 1]));
  const crossover = drawChains(chains, positions, new Set(Object.keys(nodes)), new Set());
  assert.deepEqual(crossover, [[10, 40, 35, 72]]);
  const otherBerths = columns.slice(1, -1).map((x) => ({ x, y: 110, berths: [{}, {}] }));
  const packed = berthColumns([...crossover, [0, 110, 50, 110]], otherBerths);
  assert.deepEqual(packed.lines, [
    [packed.project(10), 40, packed.project(35), 72],
    [packed.project(0), 110, packed.project(50), 110],
  ]);
  assert.ok(packed.project(35) - packed.project(10) > 150);
  assert.ok(packed.points.every(({ x, y }) => y === 110 && x >= 0 && x <= packed.project(50)));
});

test('rails may meet at common endpoints and stay separate everywhere else', () => {
  const curve = [0, 12, 100, 48];
  assert.ok(railConflict(curve, [0, 48, 100, 12]));
  assert.ok(railConflict(curve, [50, 30, 75, 30]));
  assert.ok(railConflict([10, 30, 80, 30], [50, 30, 100, 30]));
  assert.equal(railConflict(curve, [0, 12, 100, 12]), false);
  assert.equal(railConflict(curve, [100, 48, 140, 50]), false);
});

test('zoom keeps an isolated turnout smooth and protects the clearance beside a bay', () => {
  const turnout = { road: true, curve: true, x1: 0, y1: 0, x2: 100, y2: 80 };
  const bay = { road: true, x1: 10, y1: 60, x2: 50, y2: 60 };
  const at = turnoutPaths([turnout, bay]);
  assert.equal(at((x) => x)(turnout).split(' C ').length, 2);
  const xMap = new Map([
    [0, 0],
    [10, 10],
    [50, 95],
    [100, 100],
  ]);
  const path = at((x) => xMap.get(x))(turnout).split(' C ');
  const sectionEnds = path.slice(1).map((c) => c.split(' ').map(Number).slice(-2));
  assert.deepEqual(
    sectionEnds.find(([x]) => x === 95),
    [95, 40],
  );
});

function checkDrawing(panel, station) {
  const lines = panel.network.lines.toSorted((a, b) => a[0] - b[0]);
  for (const [i, a] of lines.entries()) {
    assert.ok(a[0] < a[2], station + ' reversed or vertical rail');
    for (let j = i + 1; j < lines.length && lines[j][0] <= a[2]; j++) {
      assert.equal(railConflict(a, lines[j]), false, station + ' intersecting rails ' + a + ' and ' + lines[j]);
    }
  }
  const arrows = panel.network.arrows ?? [];
  assert.equal(arrows.length, (panel.network.exits ?? []).length);
  for (const [x, y, direction] of arrows) {
    assert.ok(
      lines.some(([a, h, b, j]) => h === y && j === y && b - a >= 24 && (direction > 0 ? b === x : a === x)),
      station + ' missing level lead at ' + [x, y],
    );
  }
  if (['WINWCKJ', 'WRGTNBQ', 'ACGJN'].includes(station)) {
    for (const road of ['DF', 'UF']) {
      const y = panel.leftLevels[road];
      let end = 0;
      for (const [a, h, b, j] of lines) if (h === y && j === y && a === end) end = b;
      assert.equal(end, panel.width, station + ' ' + road + ' continuous level running line');
    }
  }
}

for (const route of [north, south]) {
  test(route.name + ' preserves the physical panel boundaries, buffers and berth locations', () => {
    let previous;
    for (const station of locateBerths(route.tracks)) {
      const panel = platformScene(station);
      checkDrawing(panel, station.id);
      const graph = network.stations[station.id];
      if (previous) {
        assert.deepEqual(previous.right, graph.left, 'common TPS nodes entering ' + station.name);
      }
      previous = { id: station.id, right: graph.right ?? graph.network.south };
      if (station.id !== 'PRST') {
        const degree = new Map();
        for (const edge of graph.edges) for (const n of edge) degree.set(n, (degree.get(n) ?? 0) + 1);
        const ends = [...degree]
          .filter(([, d]) => d === 1)
          .map(([id]) => id)
          .sort();
        const classified = [
          ...Object.keys(graph.left),
          ...Object.keys(graph.right),
          ...Object.keys(graph.exits),
          ...graph.buffers,
        ].sort();
        assert.deepEqual(ends, classified, 'classified physical ends at ' + station.name);
      }
      const allowed = new Set(
        [...panel.network.buffers, ...(panel.network.exits ?? []).map(([x, y]) => [x, y])].map((p) => p.join()),
      );
      const neighbours = new Map();
      for (const [a, y, b, z] of panel.network.lines) {
        if (a === b && y === z) continue;
        const ends = [
          [a, y],
          [b, z],
        ].map((p) => p.join());
        for (const [n, v] of [ends, ends.slice().reverse()]) {
          if (!neighbours.has(n)) neighbours.set(n, new Set());
          neighbours.get(n).add(v);
        }
      }
      for (const [n, ns] of neighbours) {
        const x = Number(n.split(',')[0]);
        if (ns.size === 1 && x !== 0 && x !== panel.width)
          assert.ok(allowed.has(n), station.id + ' stray end ' + n);
      }
      const drawn = new Set(panel.points.map((p) => p.berth.id));
      for (const b of station.berths.filter((b) => b.platform))
        assert.ok(drawn.has(b.id), station.id + ' ' + b.id);
    }
  });
}

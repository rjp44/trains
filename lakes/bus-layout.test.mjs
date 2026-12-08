import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BusPaths, vehicleView, vehicleScale, makePath, placeVehicles, routeBearing } from './public/bus-layout.mjs';
import { project, railBearing, visibleFixes } from './public/model.mjs';
import { Timetable } from './public/timetable.mjs';

const read = (name) => JSON.parse(readFileSync(new URL('./public/data/' + name + '.json', import.meta.url)));
const inside = () => true;
// Project the four corners of each rotated icon onto both vehicles' axes.
function corners(m, unit) {
  const a = (m.bearing ?? 90) * Math.PI / 180, fx = Math.sin(a), fy = -Math.cos(a);
  const scale = unit * m.size, nose = m.path ? 2.5 : 0;
  const l = m.path ? 19.3 : 19, w = m.path && vehicleView(m.bearing) === 'roof' ? 8.3 : 11.5;
  return [[l,w],[l,-w],[-l,-w],[-l,w]].map(([along, side]) =>
    [m.x + scale * ((along + nose) * fx + side * fy), m.y + scale * ((along + nose) * fy - side * fx)]);
}
function checkSpacing(markers, unit = 1) {
  for (const [i, a] of markers.entries()) {
    for (const b of markers.slice(0, i)) {
      if (!a.path && !b.path) continue;
      const ca = corners(a, unit), cb = corners(b, unit);
      const clear = [a, b].some(m => {
        const angle = (m.bearing ?? 90) * Math.PI / 180;
        return [angle, angle + Math.PI / 2].some(t => {
          const project = ([x,y]) => x * Math.sin(t) - y * Math.cos(t);
          const pa = ca.map(project), pb = cb.map(project);
          return Math.min(...pa) >= Math.max(...pb) - 0.0001 || Math.min(...pb) >= Math.max(...pa) - 0.0001;
        });
      });
      assert.ok(clear, a.id + ' overlaps ' + b.id + ' at unit ' + unit);
    }
  }
}

test('journey direction survives a local zigzag and conflicting or absent GPS reports', () => {
  const outbound = [
    [0, 12],
    [0, 1],
    [1, 1],
    [1, 0],
    [0, 0],
    [0, -12],
  ];
  const trips = [
    { route: '599', pattern: 0, path: 0 },
    { route: '599', pattern: 1, path: 1 },
  ];
  const routes = new BusPaths(
    {
      paths: [outbound, outbound.toReversed()],
      patterns: [
        [['A'], ['B']],
        [['B'], ['A']],
      ],
      trips,
    },
    (p) => p,
  );
  for (const bearing of [0, 90, 180, 270, null]) {
    const v = { route: '599', origin: 'A', terminus: 'B', bearing };
    for (const trip of [trips[0], null]) {
      const m = routes.locate(v, 1, 0.5, trip, null);
      assert.equal(m.bearing, 0);
    }
    assert.equal(routes.locate({ ...v, origin: 'B', terminus: 'A' }, 1, 0.5, null, null).bearing, 180);
  }
});

test('vehicle elevations agree in all four quadrants with a three-quarter view on each diagonal', () => {
  for (const northSouth of [0, 180])
    for (const sign of [-1, 1])
      for (const [offset, view] of [[0, 'roof'], [22.5, 'roof'], [22.51, 'oblique'], [45, 'oblique'],
        [67.49, 'oblique'], [67.5, 'side'], [90, 'side']])
        assert.equal(vehicleView((360 + northSouth + sign * offset) % 360), view);
  assert.equal(vehicleView(360), 'roof');
  for (const unknown of [null, undefined, NaN, Infinity, -1, 361]) assert.equal(vehicleView(unknown), 'front');
});

test('coastal trains keep their elevation and reverse their cab on the return working', () => {
  const { track, stations } = read('rail').lines.coast;
  for (const [lastCode, nextCode, view] of [
    ['BOC', 'RAV', 'roof'], ['DRI', 'SSC', 'oblique'], ['KBK', 'CAK', 'side'],
  ]) {
    const vertex = code => stations.find(s => s.code === code).vertex;
    const i = Math.floor((vertex(lastCode) + vertex(nextCode)) / 2);
    const point = track[i].map((v, j) => (v + track[i + 1][j]) / 2);
    const heading = (from, to) => railBearing({lastCode: from, nextCode: to}, point, track, stations);
    const out = heading(lastCode, nextCode), back = heading(nextCode, lastCode);
    assert.equal(vehicleView(out), view);
    assert.equal(vehicleView(back), view);
    assert.ok(Math.abs((360 + back - out) % 360 - 180) < 0.00001);
    assert.equal(vehicleView(railBearing({}, point, track, stations)), 'front');
  }
});

test('the overlapping Drigg trace faces Seascale on both map and tablet coordinates', () => {
  const { track, stations } = read('rail').lines.coast;
  const point = project([-3.43000415, 54.37016505], read('map').frame);
  const packed = track.map(point => point.map(x => Math.round(x * 8) / 8));
  for (const line of [track, packed])
    for (const [lastCode, nextCode, expected] of [['DRI', 'SSC', 319], ['SSC', 'DRI', 139]]) {
      const heading = railBearing({lastCode, nextCode}, point, line, stations);
      assert.ok(Math.abs(heading - expected) < 5);
    }
});

test('buses line up on their own paths at a rail crossing and keep trip order and IDs', () => {
  const east = makePath([
      [0, 100],
      [270, 100],
    ]),
    north = makePath([
      [135, 250],
      [135, 0],
    ]);
  const markers = [
    { id: 'train', x: 135, y: 100, bearing: 90 },
    ...[0, 1, 2].map((i) => ({
      id: 'east' + i,
      x: 134 + i,
      y: 100,
      path: east,
      pathId: 0,
      distance: 134 + i,
      bearing: 90,
    })),
    { id: 'north', x: 135, y: 101, path: north, pathId: 1, distance: 149, bearing: 0 },
  ];
  const place = (input) =>
    placeVehicles(
      input.map((v) => ({ ...v })),
      1,
      inside,
    ).sort((a, b) => a.id.localeCompare(b.id));
  const result = place(markers);
  assert.deepEqual(result, place(markers.toReversed()));
  checkSpacing(result);
  const eastbound = result.filter((m) => m.path === east);
  assert.deepEqual(
    eastbound.map((m) => m.y),
    [100, 100, 100],
  );
  assert.ok(eastbound[0].x < eastbound[1].x && eastbound[1].x < eastbound[2].x);
  assert.equal(result.find((m) => m.id === 'north').x, 135);
  const train = result.find((m) => m.id === 'train');
  assert.deepEqual([train.x, train.y, train.size], [135, 100, 1]);
});

test('matched buses queue on the centreline and return to their reported progress as space opens', () => {
  const path = makePath([[0,0], [220,0]]);
  const buses = [90,91,92].map((distance,i) =>
    ({id: String(i), x: distance, y: 3, path, pathId: 0, distance}));
  const placed = placeVehicles(buses, 1, inside);
  assert.deepEqual(placed.map(m => m.y), [0,0,0]);
  assert.ok(placed[0].x < placed[1].x && placed[1].x < placed[2].x);
  checkSpacing(placed);
  const [single] = placeVehicles([placed[1]], 1, inside);
  assert.deepEqual([single.x, single.y], [91,0]);
  const close = placeVehicles(placed, 0.02, inside);
  assert.deepEqual(close.map(m => m.x), [90,91,92]);
});

test('opposing services use their own left lane only when the shared road is full', () => {
  for (const [dx,dy] of [[8,0], [0,8], [8,8], [-8,8]]) {
    const forward = makePath([[0,0], [dx,dy]]), reverse = makePath([[dx,dy], [0,0]]);
    const distance = Math.hypot(dx,dy)/2;
    const raw = [forward,reverse].map((path,i) => ({path, pathId:i, id:String(i), x:dx/2, y:dy/2, distance}));
    const result = placeVehicles(raw, 1, inside);
    for (const m of result) {
      const sign = m.path === forward ? 1 : -1;
      assert.ok(Math.abs(m.x - dx/2 - sign * dy / (2*distance) * 12 * m.size) < 1e-6);
      assert.ok(Math.abs(m.y - dy/2 + sign * dx / (2*distance) * 12 * m.size) < 1e-6);
    }
    assert.equal((result[0].bearing + 180) % 360, result[1].bearing);
    checkSpacing(result);
  }
});

test('overflow buses sharing a bend lie abreast on a common tangent', () => {
  const path = makePath([[0,0], [4,0], [8,4]]);
  const buses = [2,6].map((distance,i) => ({path, pathId:0, id:String(i), x:2, y:2, distance}));
  const [a,b] = placeVehicles(buses, 1, inside);
  assert.equal(a.drawDistance,b.drawDistance);
  assert.equal(a.bearing,b.bearing);
  const angle = a.bearing * Math.PI/180;
  assert.ok(Math.abs((b.x-a.x) * Math.sin(angle) - (b.y-a.y) * Math.cos(angle)) < 1e-6);
  assert.ok(-(b.x-a.x) * Math.cos(angle) - (b.y-a.y) * Math.sin(angle) > 0);
  checkSpacing([a,b]);
});

test('overview icons stay comparable on crowded routes, including unmatched GPS fixes', () => {
  const path = makePath([[0, 0], [8, 0]]);
  const train = {id: 'train', x: 0, y: 0, bearing: 90};
  const bus = {id: 'bus', x: 4, y: 0, bearing: 90, path, pathId: 0, distance: 4};
  const unmatched = {id: 'unmatched', x: 90, y: 90};
  for (const zoom of [1, 1.76, 4, 24]) {
    const unit = vehicleScale(zoom);
    const placed = placeVehicles([train, bus, unmatched].map(m => ({...m})), unit, inside);
    assert.deepEqual(placed.map(m => m.size), [0.85, 0.85, 0.85]);
    assert.ok(placed[1].y < 0 && placed[1].y >= -24 * 0.85 * unit - 1e-9);
    assert.equal(placed[1].bearing, 90);
    assert.deepEqual([placed[0].x, placed[0].y], [0, 0]);
    checkSpacing(placed, unit);
  }
  assert.equal(vehicleScale(1), 0.8);
  assert.equal(vehicleScale(4), 1.7);
});

test('all recorded bus journeys fit beside other vehicles at tablet and phone overview scales', () => {
  const frame = read('map').frame,
    tt = new Timetable(read('timetable')),
    rail = read('rail').lines;
  const paths = new BusPaths(tt, (p) => project(p, frame));
  for (const snapshot of read('replay').frames) {
    for (const unit of [0.25, 1, 1.75]) {
      const raw = visibleFixes(snapshot, snapshot.time).map((v) => {
        const [x, y] = project(v.point, frame);
        if (rail[v.route])
          return {
            id: v.id,
            x,
            y,
            bearing: railBearing(v, [x, y], rail[v.route].track, rail[v.route].stations),
          };
        const trip = tt.match(v);
        assert.ok(trip);
        const duration = tt.patterns[trip.pattern].at(-1)[1];
        const expected = Math.max(0, Math.min(1, (v.time - Date.parse(v.departure)) / (1000 * duration)));
        const result = paths.locate(v, x, y, trip, expected);
        assert.ok(result && Number.isFinite(result.bearing));
        return { id: v.id, x, y, ...result };
      });
      const markers = placeVehicles(
        raw.map((m) => ({ ...m })),
        unit,
        inside,
      );
      checkSpacing(markers, unit);
      for (const [i, m] of markers.entries()) {
        if (!m.path) {
          assert.deepEqual([m.x, m.y], [raw[i].x, raw[i].y]);
          continue;
        }
        assert.equal(m.bearing, routeBearing(m.path, m.drawDistance));
        const end = m.path.findIndex((p,j) => j && p.distance >= m.drawDistance);
        const a = m.path[end-1], b = m.path[end];
        const t = (m.drawDistance - a.distance) / (b.distance - a.distance);
        const dx = m.x - (a.x + t*(b.x-a.x)), dy = m.y - (a.y + t*(b.y-a.y));
        const angle = m.bearing * Math.PI/180;
        assert.ok(Math.abs(dx*Math.sin(angle) - dy*Math.cos(angle)) < 1e-6);
        const left = (-dx*Math.cos(angle) - dy*Math.sin(angle)) / (unit*m.size);
        assert.ok([0,12,24].some(lane => Math.abs(left - lane) < 1e-6), m.id + ' far from its road');
      }
    }
  }
});

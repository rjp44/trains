import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVehicleFeed } from './feeds.mjs';
import { createMovementFeed, movementFix } from './rail-movements.mjs';
import { expireMs, visibleFixes } from './public/model.mjs';

const now = Date.parse('2026-12-08T14:46:00Z');
const id = '112C12MP08';
function report(crs, minutes, extra) {
  return { crs, actual_ts: new Date(now - minutes * 60_000).toISOString(), event_type: 'DEPARTURE', ...extra };
}
function journey(calls, train_id = id) {
  return { service: { train_id, toc_id: '23' }, calls };
}
test('movement pins use the last actual report, its age and a verified route', () => {
  const cases = [
    [['OXN', 'KEN'], 'rail', -1],
    [['ASK', 'BIF'], 'coast', -1],
    [['LAN', 'OXN'], 'wcml', 1],
  ];
  for (const [[prev, last], route, direction] of cases) {
    const end = report(last, 1, {event_type: 'ARRIVAL'});
    const v = movementFix(id, journey([end, report('', 1, {location:'Area alias'}), report(prev, 6)]), now);
    assert.equal(v.route, route);
    assert.equal(v.direction, direction);
    assert.equal(v.lastStop, true);
    assert.equal(v.lastTime, '14:45');
    assert.equal(v.time, Date.parse(end.actual_ts));
    assert.equal(v.precision, 'Last reported location');
    assert.ok(v.point[0] < -2 && v.point[1] > 54);
    assert.equal(v.destination, undefined);
  }
  const shap = movementFix(id, journey([report('PNR', 12), report('', 2, {location:'Shap'})]), now);
  assert.equal(shap.route, 'wcml');
  assert.equal(shap.direction, -1);
  assert.equal(shap.lastStop, false);
  for (const calls of [
    [report('KEN', 11)], [report('KEN', -2)], [report('KEN', 1, {train_terminated:true})],
    [report('WTH', 3), report('PRN', 1)], [report('PRE', 2), report('LAN', 1)],
    [report('LAN', 2), report('CNF', 1)], [report('CAR', 1)], [report('OXN', 1)],
    [report('PNR', 44), report('PRE', 8), report('LAN', 1)],
  ]) assert.equal(movementFix(id, journey(calls), now), null);
  assert.equal(movementFix(id, journey([report('KEN', 1)], 'DIFFERENT'), now), null);
});

test('feed switches an empty national map to movements, then replaces fallback IDs on recovery', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  let trains = [], lookups = 0, boards = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    const path = new URL(url).pathname;
    if (path === '/map/trains') return Response.json({generated_at:new Date().toISOString(), trains});
    if (path.startsWith('/boards/')) {
      boards++;
      const crs = path.split('/').pop();
      return Response.json({crs, movements: [{train_id:id, ...report(crs, 2)}]});
    }
    if (path === '/services/' + id) {
      lookups++;
      return Response.json(journey([report('OXN', 4), report('KEN', 1)]));
    }
    return new Response('bus archive');
  });
  const snapshot = createVehicleFeed(() => ({updated:new Date().toISOString(), rows:[]}));
  const [first, same] = await Promise.all([snapshot(), snapshot()]);
  assert.equal(first.rail.source, 'movements');
  assert.equal(same.rail.vehicles[0].id, 'rail-' + id);
  assert.equal(lookups, 1);
  const boardCount = boards;
  t.mock.timers.tick(31_000);
  await snapshot();
  assert.equal(boards, boardCount);
  assert.equal(lookups, 1);
  trains = [{id:'national', last:{crs:'KEN'}, next:{crs:'OXN'}, lat:54.31, lon:-2.72}];
  t.mock.timers.tick(31_000);
  const recovered = await snapshot();
  assert.deepEqual(visibleFixes(recovered, Date.now()).map(v => v.id), ['rail-national']);
  assert.equal(lookups, 1);
  // A populated national feed can legitimately have no trains in our area.
  trains = [{...trains[0], lat:51.5}];
  t.mock.timers.tick(expireMs);
  assert.deepEqual((await snapshot()).rail.vehicles, []);
  assert.equal(lookups, 1);
});

test('partial polls preserve only unresolved recent fixes, and a termination removes a train immediately', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  let failed = false, terminated = false;
  const other = '112C11MO08';
  t.mock.method(globalThis, 'fetch', async url => {
    const path = new URL(url).pathname;
    if (path.startsWith('/boards/')) {
      const crs = path.split('/').pop();
      return Response.json({crs, movements: [id,other].map(train_id => ({train_id, ...report(crs, 1)}))});
    }
    const target = path.split('/').pop();
    if (failed && target === id) return new Response(null,{status:503});
    return Response.json(journey([report('KEN', 1, {train_terminated:terminated})], target));
  });
  const read = createMovementFeed();
  assert.equal((await read()).vehicles.length, 2);
  failed = terminated = true;
  t.mock.timers.tick(61_000);
  const partial = await read();
  assert.ok(partial.partial && partial.ok);
  assert.deepEqual(partial.vehicles.map(v => [v.id, v.time]), [['rail-' + id, now-60_000]]);
  t.mock.timers.tick(expireMs);
  assert.deepEqual((await read()).vehicles, []);
});

test('fallback stops queueing requests on a rate limit and respects Retry-After', async t => {
  t.mock.timers.enable({apis:['Date'], now});
  let requests = 0;
  t.mock.method(globalThis, 'fetch', () => {
    requests++;
    return new Response(null, {status:429, headers:{'Retry-After':'180'}});
  });
  const read = createMovementFeed();
  const result = await read(), first = requests;
  assert.equal(result.ok, false);
  assert.equal(result.failure.status, 429);
  assert.ok(first <= 6);
  t.mock.timers.tick(120_000);
  await read();
  assert.equal(requests, first);
  t.mock.timers.tick(61_000);
  await read();
  assert.ok(requests > first);
});

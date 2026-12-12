import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Corridor, withStationReports, berthDiagram, junctionReplayPoints, junctionPathSlots } from '../rail.mjs';
import { createProjection } from '../esp32/projection.mjs';
import { watchStations } from '../public/rail-watch.mjs';
import { trainLabel } from '../public/train-label.mjs';

const asset = name => readFileSync(new URL('../public/data/'+name, import.meta.url));
const layout = JSON.parse(asset('corridor.json')), recording = JSON.parse(asset('christmas-replay.json'));
const diagram = berthDiagram(layout), points = junctionReplayPoints(layout, diagram);
const tunesByHead = {'1P25':'polar','1H25':'wish','1Y25':'joy','6S25':'deck',
  '6B25':'jingle','6T25':'deck','1B25':'birthday'};

test('Christmas labels resolve on both panels and the birthday trains terminate together at Hemel', () => {
  const board = new Corridor(layout, undefined, points), {project, markers} = createProjection(layout, points);
  const seen = new Map(), times = Map.groupBy(recording.frames, f => f.time);
  const stations = watchStations(layout);
  for (const [time, frames] of times) {
    const ms = time - recording.startTime;
    for (const f of frames) board.apply(f);
    const state = withStationReports(board);
    const active = markers.filter(b => state.values[b.id]);
    assert.ok(active.length >= 1 && active.length <= 6);
    const snapshot = project(board, s => recording.hemelCalls[s?.id]);
    for (const marker of active) {
      const head = state.values[marker.id];
      const service = state.services[marker.id.slice(0,2)+'/'+head];
      assert.equal(service.head, head);
      const row = snapshot.rows[markers.indexOf(marker)];
      assert.equal(row[2], head);
      assert.equal(row[6], trainLabel(service));
      if (service.operator === 'px') {
        const short = {'Birmingham Snow Hill':'BSW', Hollybush:'HOL', Yelverton:'YEL'}[service.destination];
        assert.equal(row[6], short+'px');
        assert.match(row[5], /Polar Express/);
      }
      if (service.operator === 'LT') {
        assert.equal(service.destination,'Angel');
        assert.equal(marker.track.branch,'dc');
        assert.equal(row[6],'ZANLT');
      }
      if (service.operator === 'se') {
        assert.equal(row[6], 'FRTse');
        assert.ok(row[5].includes(service.load));
      }
      if (seen.has(head)) assert.equal(seen.get(head),service.id);
      seen.set(head,service.id);
    }
    for (const cue of recording.cues.filter(c => c.ms === ms)) {
      const station = stations.find(s => s.id === cue.station);
      assert.ok(station.berths.some(([id]) => tunesByHead[board.values[id]] === cue.tune),
        'A horn coincides with its own working at the watched station');
    }
    if (ms < 372000) {
      assert.notEqual(state.values.R13144, '1B25');
      assert.notEqual(state.values.R15145, '1A25');
    } else {
      assert.deepEqual(active.map(m => m.id), ['R13144','R15145']);
      for (const [berth,head,origin,line,slot] of [
        ['R13144','1B25','Pickering','Up fast',0], ['R15145','1A25','St Albans','Down slow',2]]) {
        assert.equal(state.values[berth],head);
        const row = snapshot.rows[markers.findIndex(m => m.id === berth)];
        assert.equal(row[6],'HMLbd');
        assert.deepEqual(snapshot.cards[slot].slice(0,4),[head,line+' | At Hemel',
          origin+' to Hemel Hempstead','Birthday Express | Booked 08:31 | on time']);
      }
    }
  }
  assert.equal(seen.size,14);
  assert.ok(recording.frames.some(f => f.time-recording.startTime === 372000 &&
    f.values?.R13144 === '1B25' && f.values?.R15145 === '1A25'));
  assert.equal(recording.frames.at(-1).time - recording.startTime,396000);
  assert.deepEqual(recording.cues.filter(c => c.tune === 'birthday').map(c => [c.ms,c.down]), [[372000,false]]);
  assert.deepEqual(recording.cues.filter(c => c.station === 'HML').map(c => [c.ms,c.tune,c.stops]),
    [[6000,'polar',true],[24000,'deck',false],[138000,'wish',true],[156000,'jingle',false],
     [270000,'joy',true],[288000,'deck',false],[372000,'birthday',true]]);
  assert.equal(trainLabel({id:'real',operator:'SE',freightCategory:'General freight'}),'FRT');
  assert.equal(trainLabel({id:'real',operator:'VT',destination:'Hollybush'}),'');
});

test('the birthday trains take the Abbey yard connection to Bushey and the Up Fast from the north', () => {
  const board = new Corridor(layout, undefined, points), {markers} = createProjection(layout, points);
  const route = [], fast = [], id = 'XM1A25BD25';
  for (const [time, frames] of Map.groupBy(recording.frames, f => f.time)) {
    for (const f of frames) board.apply(f);
    const state = withStationReports(board);
    const pickering = markers.filter(m => state.values[m.id] === '1B25');
    assert.ok(pickering.length <= 1);
    if (pickering.length && fast.at(-1) !== pickering[0].id) fast.push(pickering[0].id);
    const occupied = markers.filter(m => state.values[m.id] === '1A25');
    assert.ok(occupied.length <= 1, 'one marker per train');
    const berth = occupied[0];
    if (berth) {
      const service = state.services[berth.id.slice(0,2)+'/1A25'];
      assert.equal(service.id,id);
      assert.equal(service.origin,'St Albans');
      assert.equal(service.destination,'Hemel Hempstead');
    }
    if (route.at(-1)?.berth !== berth?.id) route.push({berth:berth?.id, ms:time-recording.startTime});
  }
  const track = id => layout.tracks.find(t => t.id === id).berths;
  assert.deepEqual(fast, track('UF').filter(b => b.mile >= 0).reverse().map(b => b.id));
  const connection = layout.junction.paths.find(path => path.route === 'abbey');
  const bay = layout.junction.paths.find(path => path.route === 'bay');
  const joins = ['WJXYRD','WJXUSJ'].map(id => points.find(point => point.id === id));
  assert.deepEqual(joins.map(p => [p.x,p.lane]),
    [junctionPathSlots(diagram, connection)[0], junctionPathSlots(diagram, bay)[0]]);
  const beyondJunction = track('US').filter(b => diagram.positions.get(b.id) < joins[1].x).reverse();
  assert.deepEqual(beyondJunction.slice(0,2).map(b => b.id), ['WJ0364', 'WJ0362']); // Bushey approach and station.
  const toHemel = track('DS').filter(b => b.mile <= 0).map(b => b.id);
  assert.deepEqual(route.map(s => s.berth), ['ABSAA','ABPKT','ABHWW','ABBWO','ABGSN','ABWFN','WJ0856',
    ...joins.map(p => p.id), ...beyondJunction.map(b => b.id), undefined, ...toHemel]);
  const live = createProjection(layout), replay = createProjection(layout, points);
  assert.equal(live.fingerprint, replay.fingerprint);
  assert.deepEqual(replay.markers.slice(0, live.markers.length), live.markers);
  for (const point of joins) assert.ok(!new Corridor(layout).meta.has(point.id));
  const gap = route.findIndex(s => !s.berth);
  assert.equal(route[gap+1].ms-route[gap].ms,18000);
});

test('each Christmas cue has a packaged stereo horn, with room for the whole birthday song', () => {
  const manifest = JSON.parse(readFileSync(new URL('../apps/hemel/app.json',import.meta.url)));
  for (const tune of new Set(recording.cues.map(c => c.tune))) {
    const name = recording.tunes[tune];
    assert.ok(manifest.data.includes(name));
    const wav = asset(name);
    assert.equal(wav.toString('ascii',0,4),'RIFF');
    assert.equal(wav.readUInt16LE(20),1);
    assert.equal(wav.readUInt16LE(22),2);
    assert.equal(wav.readUInt32LE(24),16000);
    assert.equal(wav.readUInt16LE(34),16);
    if (tune === 'birthday') {
      const seconds = wav.readUInt32LE(40)/wav.readUInt32LE(28);
      assert.ok(seconds > 10 && seconds < 24);
    }
  }
});

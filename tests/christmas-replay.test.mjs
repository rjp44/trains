import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Corridor } from '../rail.mjs';
import { createProjection } from '../esp32/projection.mjs';
import { watchStations } from '../public/rail-watch.mjs';
import { trainLabel } from '../public/train-label.mjs';

const asset = name => readFileSync(new URL('../public/data/'+name, import.meta.url));
const layout = JSON.parse(asset('corridor.json')), recording = JSON.parse(asset('christmas-replay.json'));
const tunesByHead = {'1P25':'polar','1H25':'wish','1Y25':'joy','6S25':'deck',
  '6B25':'jingle','6T25':'deck','1B25':'birthday'};

test('Christmas labels resolve on both panels and the final working terminates at Hemel', () => {
  const board = new Corridor(layout), {project, markers} = createProjection(layout);
  const seen = new Map(), times = Map.groupBy(recording.frames, f => f.time);
  const stations = watchStations(layout);
  for (const [time, frames] of times) {
    const ms = time - recording.startTime;
    for (const f of frames) board.apply(f);
    const active = markers.filter(b => board.values[b.id]);
    assert.ok(active.length >= 1 && active.length <= 4);
    const snapshot = project(board, s => recording.hemelCalls[s?.id]);
    for (const marker of active) {
      const head = board.values[marker.id];
      const service = board.services[marker.id.slice(0,2)+'/'+head];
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
    if (ms >= 372000) {
      assert.deepEqual(active.map(m => m.id), ['R15145']);
      assert.equal(board.values.R15145,'1B25');
      const row = snapshot.rows[markers.indexOf(active[0])];
      assert.equal(row[6],'HMLbd');
      assert.equal(row[4],'Pickering to Hemel Hempstead');
      assert.deepEqual(snapshot.cards[2].slice(0,4),['1B25','Down slow | At Hemel',
        'Pickering to Hemel Hempstead','Birthday Express | Booked 08:31 | on time']);
    }
  }
  assert.equal(seen.size,13);
  assert.equal(recording.frames.at(-1).time - recording.startTime,396000);
  assert.equal(recording.cues.filter(c => c.tune === 'birthday').length,1);
  assert.deepEqual(recording.cues.filter(c => c.station === 'HML').map(c => [c.ms,c.tune,c.stops]),
    [[6000,'polar',true],[24000,'deck',false],[138000,'wish',true],[156000,'jingle',false],
     [270000,'joy',true],[288000,'deck',false],[372000,'birthday',true]]);
  assert.equal(trainLabel({id:'real',operator:'SE',freightCategory:'General freight'}),'FRT');
  assert.equal(trainLabel({id:'real',operator:'VT',destination:'Hollybush'}),'');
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

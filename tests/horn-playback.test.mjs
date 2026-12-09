import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { trainSound } from '../web/panel/horn.mjs';
import { inWindow, timeWindow } from '../web/panel/time-window.mjs';

test('local time windows span local midnight and exclude their end', () => {
  const night = { enabled: true, from: '22:00', to: '07:00' };
  for (const [stamp, active] of [
    ['2026-07-01T21:59:59', false], ['2026-07-01T22:00:00', true],
    ['2026-07-02T00:00:00', true], ['2026-07-02T07:00:00', false],
  ]) assert.equal(inWindow(night, Date.parse(stamp)), active);
  assert.equal(timeWindow({enabled: true, from: '25:00', to: '07:00'}).enabled, false);
});

test('the browser reuses one horn sample and honours volume, direction and alert mode', async t => {
  const starts = [], routes = [], levels = [], requests = [];
  let clock = 0, networkUp = false;
  class Node {
    connect(dest, from, to) {
      if (from !== undefined) routes.push([from, to]);
      return dest;
    }
  }
  class Audio {
    state = 'running';
    destination = new Node();
    get currentTime() { return clock; }
    async decodeAudioData(data) {
      assert.equal(Buffer.from(data).toString('ascii', 0, 4), 'RIFF');
      return { duration: 1.664 };
    }
    createBufferSource() {
      return Object.assign(new Node(), { start() { starts.push(this.buffer); }, stop() { this.onended?.(); } });
    }
    createGain() {
      const gain = { value: 0 };
      levels.push(gain);
      return Object.assign(new Node(), { gain });
    }
    createChannelSplitter() { return new Node(); }
    createChannelMerger() { return new Node(); }
  }
  const page = { hidden: false, addEventListener() {} };
  const previousAudio = globalThis.AudioContext, previousDoc = globalThis.document;
  globalThis.AudioContext = Audio;
  globalThis.document = page;
  t.after(() => {
    if (previousAudio === undefined) delete globalThis.AudioContext; else globalThis.AudioContext = previousAudio;
    if (previousDoc === undefined) delete globalThis.document; else globalThis.document = previousDoc;
  });
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url.pathname);
    if (!networkUp) throw Error('offline');
    return new Response(await readFile(url));
  });
  const sound = trainSound();
  sound.select('stops');
  await sound.play(true, true); // Failed first load can retry on a later arrival.
  networkUp = true;
  await sound.play(true, false);
  assert.equal(starts.length, 0);
  sound.level(45);
  await sound.play(true, true);
  assert.equal(starts.length, 1);
  assert.equal(levels[0].value, .45);
  assert.deepEqual(routes, []);
  await sound.play(false, true);
  assert.equal(starts.length, 1);
  clock = 2;
  await sound.play(false, true);
  assert.equal(starts[0], starts[1]);
  assert.deepEqual(routes, [[0, 1], [1, 0]]);
  assert.equal(requests.length, 2);
  assert(requests.every(p => p.endsWith('/panel/train-horn.wav')));
  clock = 4;
  page.hidden = true;
  await sound.play(false, true);
  page.hidden = false;
  t.mock.method(Date, 'now', () => Date.parse('2026-12-09T12:00:00'));
  sound.setQuietWindow(0, {enabled: true, from: '22:00', to: '12:30'});
  sound.setQuietWindow(2, {enabled: true, from: '11:30', to: '13:00'});
  await sound.play(true, true);
  sound.setQuietWindow(0, {...sound.quietWindow(0), enabled: false});
  await sound.play(true, true);
  assert.equal(starts.length, 2);
  sound.setQuietWindow(2, {...sound.quietWindow(2), enabled: false});
  await sound.play(true, true);
  assert.equal(starts.length, 3);
  clock = 6;
  sound.setQuietWindow(1, {enabled:true, from:'11:00', to:'13:00'});
  await sound.playBus();
  assert.equal(starts.length, 3);
  sound.setQuietWindow(1, {...sound.quietWindow(1), enabled:false});
  await sound.playBus();
  assert(requests.at(-1).endsWith('/panel/bus-alert.wav'));
  assert.equal(starts.length, 4);
  assert.equal(levels.at(-1).value, .45);
  // The advance clip is still playing when the GPS arrival reaches the speaker.
  const waits = [];
  const timer = t.mock.method(globalThis, 'setTimeout', (callback, ms) => {
    waits.push(ms);
    clock += ms / 1000 + .001;
    queueMicrotask(callback);
  });
  await sound.playBus();
  timer.mock.restore();
  assert.equal(waits.length, 1);
  assert(waits[0] >= 1663);
  assert.equal(starts.length, 5);
  clock = 10;
  sound.select('off');
  await sound.playBus();
  await sound.play(false, true);
  assert.equal(starts.length, 5);
});

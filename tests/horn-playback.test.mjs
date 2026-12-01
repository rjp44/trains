import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { trainSound } from '../web/panel/horn.mjs';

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
      return Object.assign(new Node(), { start() { starts.push(this.buffer); } });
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
  sound.select('off');
  await sound.play(false, true);
  assert.equal(starts.length, 2);
});

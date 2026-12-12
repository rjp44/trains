import { readSetting, saveSetting } from './appearance.mjs';
import { timeWindow, inWindow } from './time-window.mjs';

export function trainSound() {
  const clips = new Map();
  let context, pending = false, next = 0;
  let mode = readSetting('sound', 'off'),
    volume = readSetting('volume', 70);
  const stored = readSetting('quietWindows');
  const windows = Array.from({length: 3}, (_, i) => timeWindow(stored?.[i]));
  let playing, replaySource, replayGeneration = 0;
  const quiet = (now = Date.now()) => windows.some(w => inWindow(w, now));

  function load(file = 'train-horn.wav') {
    if (!clips.has(file)) clips.set(file, Promise.resolve(file.startsWith('../data/') && globalThis.transportApp
      ? transportApp.asset(file.slice(3), 'audio/wav') : new URL(file, import.meta.url))
      .then(url => fetch(url))
      .then(response => {
        if (!response.ok) throw Error('Horn sample unavailable');
        return response.arrayBuffer();
      })
      .then(bytes => context.decodeAudioData(bytes))
      .catch(() => { clips.delete(file); return null; })); // Retry on the next gesture or arrival.
    return clips.get(file);
  }
  function unlock() {
    if (mode === 'off') return;
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return;
    context ??= new Audio();
    if (context.state === 'suspended') context.resume().catch(() => {});
    load();
  }
  function audible(stops) {
    return !document.hidden && context?.state === 'running' && volume > 0 &&
      (mode === 'all' || (mode === 'stops' && stops)) && !quiet();
  }
  document.addEventListener('click', unlock);
  return {
    get mode() { return mode; },
    get volume() { return volume; },
    quietWindow(i) { return windows[i]; },
    setQuietWindow(i, value) {
      windows[i] = timeWindow(value);
      saveSetting('quietWindows', windows);
      if (playing && quiet()) playing.stop();
    },
    select(value) {
      mode = value;
      saveSetting('sound', mode);
      unlock();
    },
    level(value) {
      volume = value;
      saveSetting('volume', volume);
    },
    playBus() { return this.play(true, true, "bus-alert.wav"); },
    stopReplay() {
      ++replayGeneration;
      if (replaySource) {
        replaySource.stop();
        replaySource = undefined;
        next = 0;
      }
    },
    async play(down, stops, file) {
      const replay = file?.startsWith('../data/'), generation = replayGeneration;
      // Let an arrival follow an advance clip that is still playing.
      const deadline = performance.now() + 30000;
      while (file === 'bus-alert.wav' && audible(stops) && (pending || context.currentTime < next)) {
        const wait = pending ? 50 : Math.ceil((next - context.currentTime) * 1000);
        if (performance.now() + wait > deadline) return;
        await new Promise(resolve => setTimeout(resolve, wait));
      }
      if (!audible(stops) || pending || context.currentTime < next) return;
      pending = true;
      const requested = performance.now();
      try {
        const buffer = await load(file);
        if (!buffer || (replay && generation !== replayGeneration) || !audible(stops) || performance.now() - requested > 3500) return;
        const source = context.createBufferSource(), gain = context.createGain();
        source.buffer = buffer;
        gain.gain.value = volume / 100;
        if (down) source.connect(gain);
        else {
          const split = context.createChannelSplitter(2), swap = context.createChannelMerger(2);
          source.connect(split);
          split.connect(swap, 0, 1);
          split.connect(swap, 1, 0);
          swap.connect(gain);
        }
        gain.connect(context.destination);
        next = context.currentTime + buffer.duration;
        source.start();
        playing = source;
        if (replay) replaySource = source;
        source.onended = () => {
          if (playing === source) playing = undefined;
          if (replaySource === source) replaySource = undefined;
        };
        const now = Date.now(), untilMinute = 60000 - now % 60000;
        if (untilMinute < buffer.duration * 1000 && quiet(now + untilMinute))
          source.stop(context.currentTime + untilMinute / 1000);
      } finally {
        pending = false;
      }
    },
  };
}

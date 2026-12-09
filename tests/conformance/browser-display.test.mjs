import test from 'node:test';
import assert from 'node:assert/strict';
import { solarDays, dayAt, mapAppearance } from '../../web/panel/appearance.mjs';

test('the web display uses the UK calendar date across both clock changes and expires an offline week', () => {
  for (const start of ['2026-03-27', '2026-10-23']) {
    const midnight = Date.parse(start + 'T00:00:00Z');
    const sunrise = Array.from({ length: 7 }, (_, i) => midnight / 1000 + i * 86400 + 7 * 3600);
    const sunset = sunrise.map((r) => r + 11 * 3600);
    const days = solarDays({ sunrise, sunset });
    assert.equal(days.length, 7);
    // The fourth day of each fixture is on the other side of the Sunday clock change.
    const dstAfterChange = start.includes('03');
    const localFourthDay = midnight + 3 * 86400000 - (dstAfterChange ? 3600000 : 0);
    assert.equal(dayAt(days, localFourthDay - 1), days[2]);
    assert.equal(dayAt(days, localFourthDay), days[3]);
    assert.equal(dayAt(days, midnight + 7 * 86400000), undefined);
    assert.deepEqual(solarDays({ sunrise: sunrise.slice(1), sunset }), []);
    assert.deepEqual(solarDays({ sunrise, sunset: sunrise }), []);
  }
});

test('the toolbar cycles by selected mode and immediately follows cached sun times', (t) => {
  const storage = new Map();
  const events = new EventTarget();
  const original = new Map();
  for (const [key, value] of Object.entries({
    window: events, document: events, navigator: { onLine: false },
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
  })) {
    original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  t.after(() => {
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const rise = Date.parse('2026-12-09T08:00:00Z') / 1000;
  const sunrise = Array.from({ length: 7 }, (_, i) => rise + i * 86400);
  const sunset = sunrise.map(r => r + 8 * 3600);
  let now = rise * 1000;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setInterval', () => {});
  let theme, mode;
  const open = () => mapAppearance('hemel', 'light', v => { theme = v; }, v => { mode = v; });
  const choose = open();
  choose('toggle');
  assert.deepEqual([mode, theme], ['dark', 'dark']);
  choose('toggle');
  assert.deepEqual([mode, theme], ['auto', 'dark']); // Offline with no schedule yet.

  storage.set('transport.hemel.sun', JSON.stringify({ daily: { sunrise, sunset }, fetched: now }));
  const reopened = open();
  assert.deepEqual([mode, theme], ['auto', 'light']);
  reopened('toggle');
  assert.deepEqual([mode, theme], ['light', 'light']);
  reopened('dark');
  reopened('toggle');
  assert.deepEqual([mode, theme], ['auto', 'light']);
  now = sunset[0] * 1000;
  events.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual([mode, theme], ['auto', 'dark']);
  reopened('toggle');
  assert.deepEqual([mode, theme], ['light', 'light']);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createVehicleFeed } from './feeds.mjs';

test('a successful Lakes response identifies the failing upstream and clears its failure on recovery', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-01T20:00:00Z') });
  t.mock.method(console, 'warn', () => {});
  let railResponse = () => new Response('{}', { status: 429, headers: { 'Retry-After': '90' } });
  t.mock.method(globalThis, 'fetch', url => {
    const board = new URL(url).pathname.match(/^\/boards\/(\w+)$/);
    if (board) return Response.json({ crs: board[1], movements: [] });
    return url.includes('railinfo') ? railResponse() : new Response('archive');
  });
  const snapshot = createVehicleFeed(() => ({ rows: [], updated: new Date().toISOString() }));
  async function rail() {
    t.mock.timers.tick(61_000);
    const result = await snapshot();
    assert.equal(result.bus.ok, true);
    return result.rail;
  }
  assert.deepEqual((await rail()).failure, { kind: 'http', status: 429, retrySeconds: 90 });
  railResponse = () => { throw new DOMException('timeout', 'TimeoutError'); };
  assert.deepEqual((await rail()).failure, { kind: 'timeout' });
  railResponse = () => { throw new Error('internal transport details'); };
  assert.deepEqual((await rail()).failure, { kind: 'network' });
  railResponse = () => new Response('<html>');
  assert.deepEqual((await rail()).failure, { kind: 'decode' });
  railResponse = () => Response.json({ trains: [], generated_at: new Date().toISOString() });
  const recovered = await rail();
  assert.equal(recovered.ok, true);
  assert.equal(recovered.failure, undefined);
});

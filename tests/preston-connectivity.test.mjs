import assert from 'node:assert/strict';
import { test } from 'node:test';
import { directionalScene } from '../esp32/directional-scene.mjs';
import { createProjection } from '../esp32/projection.mjs';
import corridor from '../apps/preston-crewe/data/corridor.json' with { type: 'json' };

for (const view of [0, 1]) {
  test('Preston platform access and track ends in ' + ['overview', 'section'][view], () => {
    const { markers } = createProjection(corridor);
    const scene = directionalScene(corridor, markers, view);
    // The shared straight between the two panel edges is 96 diagram units.
    const end = scene.Stations[1][2] - (view ? 96 : 48);
    const rails = scene.Lines.filter(([,, x,, ink]) => ink === 3 && x <= end);
    const neighbours = new Map();
    function join(a, b) {
      if (!neighbours.has(a)) neighbours.set(a, new Set());
      neighbours.get(a).add(b);
    }
    for (const [a, y, b, z] of rails) {
      join([a,y].join(), [b,z].join());
      join([b,z].join(), [a,y].join());
    }
    const seen = new Set();
    const stack = [neighbours.keys().next().value];
    while (stack.length) {
      const n = stack.pop();
      if (seen.has(n)) continue;
      seen.add(n);
      stack.push(...neighbours.get(n));
    }
    assert.equal(seen.size, neighbours.size, 'all drawn roads join the same network');
    const buffers = scene.Lines.filter(([a,,b,,ink]) => ink === 4 && a === b && a < end)
      .map(([a,y,,z]) => [a,(y+z)/2].join());
    assert.equal(buffers.length, 4);
    const free = [...neighbours].filter(([,ns]) => ns.size === 1).map(([id]) => id);
    assert.deepEqual(free.filter(id => !id.startsWith('0,') && !id.startsWith(end + ',')).sort(), buffers.sort());
    assert.equal(free.filter(id => id.startsWith('0,')).length, 6);
    assert.equal(free.filter(id => id.startsWith(end + ',')).length, 4);
    for (const [index, x, y] of scene.Markers.filter(([i]) => markers[i].track.id === 'PRST')) {
      assert.ok(rails.some(([a,h,b,k]) => y === h && y === k && a <= x && x <= b ||
        a === x && h === y || b === x && k === y), markers[index].id + ' sits on a rail');
    }
    for (const [id, road] of [['PX0113','P5'], ['PX0132','P5'], ['PX0114','P6'], ['PX0133','P6']]) {
      const marker = scene.Markers.find(([i]) => markers[i].id === id);
      assert.ok(marker, id);
      const [, y] = scene.Labels.find(l => l[6] === road);
      assert.equal(marker[2], y + 12);
      const rail = rails.find(([a,h,b,k]) => h === marker[2] && k === h && a <= marker[1] && marker[1] <= b);
      for (const sign of [-1, 1]) {
        const start = sign < 0 ? [rail[0],rail[1]].join() : [rail[2],rail[3]].join();
        const visit = new Set([start]), queue = [start];
        for (const node of queue) for (const next of neighbours.get(node)) {
          if (visit.has(next) || sign * (next.split(',')[0] - node.split(',')[0]) < 0) continue;
          visit.add(next);
          queue.push(next);
        }
        assert.ok(queue.some(n => n.startsWith((sign < 0 ? 0 : end) + ',')), road + ' reaches approach');
      }
    }
  });
}

import { trainWidth, trainHeight, signalRadius } from '../public/rail-symbols.mjs';
import { sampleTurnouts } from './junction-geometry.mjs';
import { platformScene, locateBerths } from './station-roads.mjs';

// Network Rail running lines determine the schematic. SMART locates reports on it.
const fastSlowLocations = new Set(
  'PRST LEYLAND BMFRLNJ GOLBRNJ WINWCKJ WRGTNBQ ACBG HARTFD WNSFD CREWECY CREWE MADELEY NTNB STAFFRD'.split(' '),
);
export function laneName(station, berth) {
  const codes = berth.lines ?? [];
  if (codes.length === 1 && fastSlowLocations.has(station.id)) {
    if (codes[0] === 'F') return 'Fast';
    if (codes[0] === 'S') return 'Slow';
  }
  if (berth.platform) return 'P' + berth.platform;
  return codes.length ? 'Line ' + codes.join('/') : '';
}
// All three views are cuts of one physical drawing. The two adjacent panels
// share the same boundary nodes in the extractor and the same road ordinates.
export function directionalScene(layout, markers, view) {
  const ids = new Map(markers.map((b, i) => [b.id, i]));
  const focus = layout.tracks.findIndex((t) => t.id === layout.focus);
  let cursor = 0;
  const stations = locateBerths(layout.tracks).map((station, index) => {
    const panel = platformScene(station);
    const p = { ...panel, station, index, left: cursor };
    cursor += p.width + 96;
    return p;
  });
  const visible = [stations, stations.slice(0, focus + 1), stations.slice(focus)][view];
  const left = visible[0].left,
    last = visible.at(-1),
    Width = last.left + last.width - left;
  const Lines = [],
    Labels = [],
    Legend = [],
    Markers = [],
    Stations = [];
  const scale = 1024 / 840;
  for (const p of visible) {
    const a = p.left - left,
      x = a + p.centre;
    Lines.push([x, 32, x, 530, 8, 24, p.index + 1]);
    Stations.push([p.station.id, p.station.name, a]);
    Labels.push([
      x,
      18,
      Math.max(130, Math.min(256, p.station.name.length * 9 + 20)),
      16,
      1,
      0,
      p.station.name,
      p.index < focus ? 1 : 2,
    ]);
  }
  for (const p of visible) {
    const a = p.left - left;
    for (let [x, y, z, h] of p.network.lines) {
      if (x > z) [x, y, z, h] = [z, h, x, y];
      if (x !== z || y !== h) Lines.push([a + x, y, a + z, h, 3, 3]);
    }
    for (const [x, y, sign] of p.network.arrows ?? []) {
      Lines.push([a + x - sign * 7, y - 4, a + x, y, 4, 2], [a + x - sign * 7, y + 4, a + x, y, 4, 2]);
    }
    for (const [x, y] of p.network.buffers) Lines.push([a + x, y - 5, a + x, y + 5, 4, 3]);
    for (const [x, y, w, name] of p.network.labels) Labels.push([a + x, y, w, 11, 1, 0, name, 0]);
    for (const [x, z, y, name] of p.network.legend) Legend.push([a + x, a + z, y, name]);
    for (const { berth, dx, y } of p.points)
      Markers.push([
        ids.get(berth.id),
        a + p.centre + dx,
        y,
        y - Math.round(17 * scale),
        berth.bit ? Math.round(signalRadius(false) * scale) : 0,
      ]);
    if (p === last) continue;
    const next = stations[p.index + 1];
    for (const [road, y] of Object.entries(p.rightLevels)) {
      if (next.leftLevels[road] !== y) throw Error('Mismatched track at ' + p.station.id + ' / ' + road);
      Lines.push([a + p.width, y, next.left - left, y, 3, 3]);
      const name = {
        DS: 'Down slow',
        US: 'Up slow',
        DF: 'Down fast',
        UF: 'Up fast',
        DH: 'Down Helsby',
        UH: 'Up Helsby',
      }[road];
      const two = !('DS' in p.rightLevels) && !('US' in p.rightLevels);
      Legend.push([a + p.width, next.left - left, y, two ? name.replace('fast', 'main') : name]);
    }
  }
  // A full-route screen covers twice the distance of a sectional screen.
  // Project every track, hit target and legend interval onto the same grid.
  const overview = view === 0;
  if (overview) {
    const half = (x) => Math.round(x / 2);
    for (const line of Lines) {
      const arrow = line[4] === 4 && line[0] !== line[2] && line[1] !== line[3] ? Math.sign(line[2]-line[0]) : 0;
      line[2] = half(line[2]);
      line[0] = arrow ? line[2] - 7 * arrow : half(line[0]);
    }
    for (const interval of Legend) {
      interval[0] = half(interval[0]);
      interval[1] = half(interval[1]);
    }
    for (const marker of Markers) marker[1] = half(marker[1]);
    for (const stop of Stations) stop[2] = half(stop[2]);
    let previousStation;
    for (const label of Labels) {
      label[0] = half(label[0]);
      if (!label[7]) continue;
      // Keep long neighbouring station names at their normal type size.
      if (
        previousStation &&
        Math.abs(label[1] - previousStation[1]) < 25 &&
        label[0] - previousStation[0] < (label[2] + previousStation[2]) / 2 + 6
      )
        label[1] = previousStation[1] - 28;
      previousStation = label;
    }
  }
  const { segments, curves } = sampleTurnouts(Lines);
  return {
    Lines: segments,
    TurnoutCurves: curves,
    Labels,
    Legend,
    LegendWidth: 90,
    TurnoutRun: overview ? 1 : 2,
    Markers: Markers.sort((a, b) => a[2] - b[2] || a[1] - b[1]),
    Width: overview ? Math.round(Width / 2) : Width,
    Stations,
    Space: [[0, 0, 0, 0], [0, 0, 0, 0], Math.round(trainWidth * scale), Math.round(trainHeight * scale)],
  };
}

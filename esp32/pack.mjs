import { optionalHemelStops } from '../public/hemel.mjs';
import { watchStations } from '../public/rail-watch.mjs';
import { operatorTags } from '../public/train-label.mjs';
import { stationApproaches, approachRoadName } from './station-approaches.mjs';
import { laneName } from './directional-scene.mjs';
import { trainWidth, trainHeight, signalRadius } from '../public/rail-symbols.mjs';
import { regionalScene } from './regional-scene.mjs';
import { resolve } from 'node:path';
// Build-time only. The device consumes const geometry and timestamped marker changes.
import { readFileSync, writeFileSync } from 'node:fs';
import { Corridor, berthDiagram, fitStationNames, junctionPathSlots, junctionReplayPoints } from '../rail.mjs';
import { createProjection } from './projection.mjs';

const [width, height] = process.argv.slice(2, 4).map(Number);
if (![width, height].every(Number.isInteger) || width < 480 || height < 272 || width > 4096 || height > 2160)
  throw Error('Choose a width of 480–4096 and a height of 272–2160 pixels.');
const data = (file) => JSON.parse(readFileSync(process.argv[6] ? resolve(process.argv[6], file + '.json') : new URL('../public/data/' + file + '.json', import.meta.url)));
const layout = data('corridor'),
  regional = layout.profile === 'regional',
  diagram = regional ? null : berthDiagram(layout);
const home = diagram?.columns.get('HML'),
  round = Math.round;
const replayPoints = regional ? [] : junctionReplayPoints(layout, diagram);
const { markers, project, fingerprint } = createProjection(layout, replayPoints);
const stations = watchStations(layout);
const markerIds = new Map(markers.map((b,i)=>[b.id,i]));
const tables = {
  watchDefault:layout.focus || 'HML',
  watchStations:stations.map(s=>[s.id,s.name,s.berths.map(([id])=>markerIds.get(id))]),
  layoutFingerprint: fingerprint,
  operatorTags: Object.entries(operatorTags).map(([code, tag]) => [code, ...tag]),
};
const out = ['// Generated from corridor.json, the panel stylesheet and bundled recordings.'];
const c = (value) => (Array.isArray(value) ? '{' + value.map(c).join(', ') + '}' : JSON.stringify(value));
function array(type, name, rows) {
  tables[name] = rows;
  out.push(
    'static constexpr ' +
      type +
      ' ' +
      name +
      '[] = {\n' +
      rows.map((row) => '  ' + c(row)).join(',\n') +
      '\n};',
  );
}
out.push(
  'static constexpr int panelWidth = ' +
    width +
    ', panelHeight = ' +
    height +
    ', markerCount = ' +
    markers.length +
    ';',
);
out.push('static constexpr uint32_t layoutFingerprint = ' + fingerprint + 'u;');
const stationsByCode = new Map(
  [...(layout.stations || []), ...layout.branches.flatMap((b) => b.stations)].map((s) => [s.code, s.name]),
);
function directionalTrack(berth) {
  if (layout.diagram !== 'directional') return '';
  const approach = approachRoadName(berth.track.id, berth.id);
  if (approach) return approach;
  const direction = { up: 'Up', down: 'Down', both: 'Up / Down' }[berth.direction];
  const line = laneName(berth.track, berth);
  return [direction, line === 'P' + berth.platform ? '' : line].filter(Boolean).join(' ');
}
array(
  'MarkerInfo',
  'markerInfo',
  markers.map((b) => [
    b.id,
    b.signal || '',
    b.bit || '',
    [
      b.track.name,
      directionalTrack(b),
      b.platform
        ? 'P' + b.platform
        : (b.kind === 'replay-point' && b.location) || stationsByCode.get(b.station) ||
          (b.kind === 'station-report' ? stationsByCode.get(b.id.slice(2)) : ''),
    ]
      .filter(Boolean)
      .join(' | '),
  ]),
);
const colours = [
  'board',
  'board-text',
  'board-muted',
  'rail',
  'platform',
  'route-dc',
  'route-abbey',
  'route-bay',
  'station-band',
  'hemel-band',
  'junction-band',
  'control-edge',
  'hemel-edge',
  'signal-on',
  'signal-off',
  'signal-unknown',
  'train-fill',
  'train-text',
  'other-description',
  'stale-description',
];
const colour = (name) => {
  const index = colours.indexOf(name);
  if (index < 0) throw Error('Unknown colour ' + name);
  return index;
};
const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
for (const [name, selector] of [
  ['dark', '.panel {'],
  ['light', ".panel[data-theme='light'] {"],
]) {
  const rules = css.split(selector)[1].split('}')[0];
  const values = colours.map((k) => '0x' + rules.match(new RegExp('--' + k + ': #([a-f0-9]{6})'))[1]);
  tables[name + 'Palette'] = values.map(Number);
  out.push('static constexpr uint32_t ' + name + 'Palette[] = {' + values.join(', ') + '};');
}

// Match the browser's diagram-only coordinate system. Fonts are quantised to the
// native sizes; the shared label fitter still prefers the full station names.
const stationNumber = new Map(stations.map((s,i)=>[s.id,i]));
function compileView(view) {
  const merged = view !== 'hemel',
    natural = merged ? 592 : 368;
  const scale = Math.min(width / 840, height / (natural * 0.82), 1.5);
  const mapWidth = width / scale,
    vertical = height / natural;
  const zoom = view === 'sector' ? 1008 / ((diagram.end - diagram.start) * 64) : view === 'hemel' ? 1 : 2;
  const centre = view === 'sector' ? (diagram.start + diagram.end) / 2 : view === 'hemel' ? home : 0;
  const pitch = (64 * zoom * (mapWidth - 132)) / 1008;
  const camera = process.argv[5] === '--tables';
  const worldWidth = Math.round((diagram.end - diagram.start) * 40 + 192);
  const fixedX = (slot) => (111 + (mapWidth - 132) / 2 + (slot - centre) * pitch) * scale;
  const x = camera ? slot => 96 + (slot - diagram.start) * 40 : fixedX;
  const left = camera ? 0 : 103 * scale, right = camera ? worldWidth : width - scale;
  const visible = (at) => camera ? at >= left && at <= right : at >= 109 * scale && at <= width - 19 * scale;
  const headers = [], legend = [];
  const lane = (n) => (64 + 44 * n) * vertical;
  const mainY = (i) => (merged ? lane(5 + i) : (97 + i * 66) * vertical);
  const segments = [],
    labels = [],
    placed = [];
  const packageTables = process.argv[5] === '--tables';
  function line(x1, y1, x2, y2, ink, weight = 2, station) {
    // Clip diagonals and horizontal tracks at the reserved track-name margin.
    if (x1 > x2) return line(x2, y2, x1, y1, ink, weight, station);
    if (x2 < left || x1 > right) return;
    const slope = x2 === x1 ? 0 : (y2 - y1) / (x2 - x1);
    if (x1 < left) {
      y1 += (left - x1) * slope;
      x1 = left;
    }
    if (x2 > right) {
      y2 -= (x2 - right) * slope;
      x2 = right;
    }
    segments.push([
      round(x1),
      round(y1),
      round(x2),
      round(y2),
      colour(ink),
      Math.max(1, round(weight * scale)),
      ...(station && packageTables ? [stationNumber.get(station) + 1] : []),
    ]);
  }
  function label(cx, cy, text, pixels, boxWidth, fg = 'board-text', bg = null, preset = 0) {
    const font = Math.min(16, Math.max(8, round(pixels / 2) * 2));
    if (camera && !preset && cx < 65 * scale) {
      legend.push([0, worldWidth, round(cy), text]);
      return;
    }
    labels.push([round(cx), round(cy), round(boxWidth), font, colour(fg), bg ? colour(bg) : -1, text, preset]);
  }
  function names(stations, y, rowStep) {
    let top = y;
    const items = stations
      .map((station) => ({ station, x: x(diagram.columns.get(station.code)) / scale }))
      .filter((s) => visible(s.x * scale));
    if (camera) {
      const primary = Math.max(14, Math.min(582, round(y - 7)));
      const second = Math.max(14, Math.min(584, primary + (rowStep > 0 ? 26 : -26)));
      for (const { station, x: at } of items) {
        headers.push([labels.length, primary, second, optionalHemelStops.has(station.code) ? 2 : 0]);
        label(at * scale, primary, station.name, 16, station.name.length * 12 + 16, 'board-text', 'board',
          { HML: 1, WFJ: 2 }[station.code] ?? 3 + stationNumber.get(station.code));
      }
      return Math.min(primary, second) - 12;
    }
    const measure = (text, size) => (text.length * Math.max(8, round((size * scale) / 2) * 2) * 0.63) / scale;
    for (const item of fitStationNames(items, 105, mapWidth - 4, measure)) {
      const cy = y + rowStep * item.row - (item.size * scale) / 2;
      const bg = !packageTables && item.station.code === 'HML' ? 'hemel-band' : 'board';
      label(
        item.labelX * scale,
        cy,
        item.label,
        item.size * scale,
        item.width * scale,
        'board-text',
        bg,
        { HML: 1, WFJ: 2 }[item.station.code] ?? 3 + stationNumber.get(item.station.code),
      );
      top = Math.min(top, cy - ((item.size + 4) * scale) / 2);
    }
    return top;
  }
  const topStations = [],
    mainStations = [],
    [dc, abbey] = layout.branches;
  const stations = layout.stations.filter(
    (s) => visible(x(diagram.columns.get(s.code))) && (camera || merged || ['APS', 'HML', 'BKM'].includes(s.code)),
  );
  for (const s of stations) {
    const at = x(diagram.columns.get(s.code)),
      junction = merged && s.code === 'WFJ';
    const shared = merged && dc.stations.some((stop) => stop.code === s.code);
    (merged && !shared ? mainStations : topStations).push(s);
    line(
      at,
      junction ? 50 * vertical : (shared ? lane(2) : mainY(0)) - 26 * scale,
      at,
      (junction ? lane(10) : mainY(3)) + 24 * scale,
      junction ? 'junction-band' : !packageTables && s.code === 'HML' ? 'hemel-band' : 'station-band',
      junction ? (camera ? 36 : 1.5 * pitch) : 24,
      s.code,
    );
  }
  // Branch-only stops have no station stripe until they are being watched.
  if (merged && packageTables) {
    for (const branch of [dc, abbey]) for (const stop of branch.stations) {
      if (layout.stations.some(s => s.code === stop.code)) continue;
      const at = x(diagram.columns.get(stop.code));
      if (visible(at)) line(at, lane(branch === dc ? 2 : 10) - 20*scale,
        at, lane(branch === dc ? 3 : 10) + 20*scale, 'board', 24, stop.code);
    }
  }
  names(topStations, 20 * vertical, Math.max(22 * scale, 21 * vertical));
  const stationLabelBottom = Math.max(0, ...labels.map(([, y, , font]) => y + font / 2 + 3));
  const fastBottom = names(mainStations, mainY(0) - (zoom < 0.6 ? 31 : 39) * scale, -22 * scale);
  for (const [i, t] of layout.tracks.entries()) {
    const y = mainY(i);
    line(x(diagram.main[i].start), y, x(diagram.main[i].end), y, 'rail');
    label(47 * scale, y, t.name, 12 * scale, 90 * scale);
    for (const s of stations) {
      if (merged && s.code === 'WFJ') continue;
      const at = x(diagram.columns.get(s.code));
      line(at - 11 * scale, y + 6 * scale, at + 11 * scale, y + 6 * scale, 'platform', 3.5);
    }
  }
  if (merged) {
    for (const path of layout.junction.paths) {
      const points = junctionPathSlots(diagram, path);
      for (let i = 1; i < points.length; i++) {
        const [a, b] = points[i - 1],
          [d, e] = points[i];
        line(x(a), lane(b), x(d), lane(e), 'route-' + path.route, 2.3);
      }
    }
    // Watford uses the junction platforms below. Harrow & Wealdstone and Bushey
    // already share station labels with the WCML.
    for (const [branch, codes, lanes] of [
      [dc, ['HRW', 'BSH'], [2, 3]],
      [abbey, ['SAA'], [10]],
    ]) {
      const stops = branch.stations.filter((s) => codes.includes(s.code));
      const ink = 'route-' + branch.id;
      for (const s of stops) {
        const at = x(diagram.columns.get(s.code));
        for (const n of lanes)
          line(at - 5 * scale, lane(n) + 5 * scale, at + 5 * scale, lane(n) + 5 * scale, ink, 3);
      }
      const extra = branch.stations.filter(s=>!layout.stations.some(main=>main.code===s.code));
      names(extra, branch === abbey ? Math.max(lane(10) + 41 * scale, 536 * vertical) : 72*vertical, 19*vertical);
    }
    layout.junction.platforms.forEach((p, i) => {
      if (!visible(x(0))) return;
      const y = lane(i + 1),
        ink = i < 4 ? 'route-dc' : i === 9 ? 'route-abbey' : 'platform';
      line(x(-0.75), y + 6 * scale, x(0.75), y + 6 * scale, ink, 4);
      label(x(0), y + (camera && p.number === '11' ? 23 : 18) * scale, 'P' + p.number, 11 * scale, 35 * scale, ink);
      if (i < 4 || p.number === '10') line(x(1), y - 4 * scale, x(1), y + 4 * scale, ink);
    });
    for (const [n, t, ink] of [
      [1, 'Watford DC', 'route-dc'],
      [2, '> Down DC', 'route-dc'],
      [3, '< Up DC', 'route-dc'],
      [9, 'Bay', 'route-bay'],
      [10, 'Abbey line', 'route-abbey'],
    ])
      label(48 * scale, lane(n), t, 12 * scale, 93 * scale, ink);
  }
  if (!camera) label(left + 55 * scale, height - 13 * scale, '< LONDON EUSTON', 10 * scale, 115 * scale, 'board-muted');
  if (!camera) label(width - 70 * scale, height - 13 * scale, 'MILTON KEYNES >', 10 * scale, 134 * scale, 'board-muted');
  for (const [index, b] of markers.entries()) {
    // The Abbey station report and the physical platform 11 berth share a
    // timetable position. Give them distinct anchors on the same platform
    // so the camera can make room when both report a train.
    const reportOffset = camera && b.kind === 'station-report' && b.station === 'WFJ' ? 0.25 : 0;
    const at = x((b.x ?? diagram.positions.get(b.id)) + reportOffset),
      branch = b.track.branch;
    if (!visible(at) || (!merged && (branch || (!camera && !b.pilot)))) continue;
    const n = b.platform
      ? layout.junction.platforms.findIndex((p) => p.number === b.platform) + 1
      : branch === 'abbey'
        ? 10
        : b.track.id === 'harrow'
          ? 2.5
          : b.track.id === 'down'
            ? 2
            : 3;
    const y = branch ? lane(b.lane ?? n) : mainY(layout.tracks.findIndex((t) => t.id === b.track.id));
    const small = zoom < (branch ? 1.7 : 0.6);
    placed.push([
      index,
      round(at),
      round(y),
      round(y - (small ? 15 : 17) * scale),
      b.bit ? Math.max(2, round(signalRadius(small) * scale)) : 0,
    ]);
  }
  placed.sort((a, b) => a[2] - b[2] || a[1] - b[1]);
  if (camera) {
    const ordered = labels.filter(l => l[7]).sort((a, b) => a[0] - b[0]);
    tables[view + 'Stations'] = ordered.map((l, i) => [
      (l[7] === 1 ? 'HML' : l[7] === 2 ? 'WFJ' : tables.watchStations[l[7] - 3][0]),
      l[6], i ? round((ordered[i - 1][0] + l[0]) / 2) : 0,
    ]);
    tables[view + 'Width'] = worldWidth;
    tables[view + 'LegendWidth'] = round(103 * scale);
    tables[view + 'Legend'] = legend;
    tables[view + 'Camera'] = { headers, focus: round(x(centre)), zoom: { sector: 0, hemel: 1.4, watford: 2.75 }[view] };
  }
  array('Segment', view + 'Lines', segments);
  array('Label', view + 'Labels', labels);
  array('Marker', view + 'Markers', placed);
  const anchor = fixedX(home) >= 109 * scale && fixedX(home) <= width - 19 * scale ? fixedX(home) : width / 2;
  const cardLeft = merged ? Math.max(4, Math.min(fixedX(1) + 8, width - 280 * scale)) : 4;
  // Beyond St Albans Abbey the lower card can extend past the Abbey track height.
  // In the Watford close-up the branch continues to the edge, so stay above its badges.
  const abbeyEnd = fixedX(diagram.columns.get('SAA')) + 32 * scale;
  const besideAbbey = merged && width - Math.max(cardLeft, abbeyEnd) >= 235 * scale;
  const fastTop = merged ? 3 : stationLabelBottom + 3;
  const fastEdge = fastBottom - (merged ? 16 : 10) * scale;
  // On short pilot screens, use some of the gap above the signal heads to fit three rows.
  const fast = [anchor, cardLeft, fastTop, merged ? fastEdge :
    Math.max(fastEdge, Math.min(fastTop + 32, mainY(0) - 24 * scale))];
  const aboveAbbey = merged && !besideAbbey;
  const slowBottom = aboveAbbey ? lane(10) - 13 * scale : height - 24 * scale;
  const slowTop = Math.min(mainY(3) + (aboveAbbey ? 18 : 26) * scale, slowBottom - 32);
  const slow = [
    anchor + (besideAbbey ? 112 : 52) * scale,
    besideAbbey ? Math.max(cardLeft, abbeyEnd) : cardLeft,
    Math.max(slowTop, mainY(3) + 12 * scale),
    slowBottom,
  ];
  tables[view + 'Space'] = [fast.map(round), slow.map(round), round(trainWidth * scale), round(trainHeight * scale)];
  out.push(
    'static constexpr Scene ' +
      view +
      'Scene = {list(' +
      view +
      'Lines), list(' +
      view +
      'Labels), list(' +
      view +
      'Markers), ' +
      [c(fast.map(round)), c(slow.map(round)), round(trainWidth * scale), round(trainHeight * scale)].join(', ') +
      '};',
  );
}
for (const [i,view] of ['sector','hemel','watford'].entries()) {
  if (regional) {
    const scene = regionalScene(layout, markers, i);
    for (const [key,value] of Object.entries(scene)) tables[view+key]=value;
    if (layout.diagram === 'directional') {
      const approaches = new Set(layout.tracks.flatMap(t => Object.values(stationApproaches(t.id)).map(z => z.name)));
      const sections = new Set(layout.slowSections.flatMap(s => [s.entry, s.exit]).filter(Boolean));
      const headers = [];
      scene.Labels.forEach((l, n) => {
        const station = l[7] && layout.tracks.find(t => t.name === l[6]);
        if (station) headers.push([n, scene.TurnoutRun ? 18 : 59, scene.TurnoutRun ? 39 : 32, Number(/\b(?:Jn|Junction)$/i.test(station.name) && !station.berths.some(b => b.platform))]);
        else if (approaches.has(l[6])) headers.push([n, 80, 80, 1]);
        else if (sections.has(l[6])) headers.push([n, 12, 12, 1]);
      });
      tables[view + 'Camera'] = { headers, focus: scene.Labels.find(l => l[7])[0], zoom: 1 };
    }
  } else compileView(view);
}
if (regional) {
  tables.viewNames=layout.views;
  tables.locationBerths=layout.tracks.map(t => [t.name,markers.findIndex(m=>m.track.id===t.id && m.id===t.berths[0].id),t.berths.length]);
  tables.solar=JSON.parse(readFileSync(resolve(process.argv[6],'../app.json'))).solar;
}

const cards = [['', '', '', '', 0]],
  details = [['', '', '', '']];
function intern(table, keyMap, row) {
  const key = JSON.stringify(row);
  if (!keyMap.has(key)) {
    keyMap.set(key, table.length);
    table.push(row);
  }
  return keyMap.get(key);
}
const detailIds = new Map([[JSON.stringify(details[0]), 0]]),
  cardIds = new Map([[JSON.stringify(cards[0]), 0]]);
for (const [name, file] of [
  ['sector', 'replay'],
  ['hemel', 'hemel-replay'],
  ['watford', 'watford-replay'],
  ...(!regional ? [['christmas', 'christmas-replay']] : []),
]) {
  const recording = data(regional ? 'replay' : file),
    board = new Corridor(layout, undefined, replayPoints);
  const start = recording.startTime ?? recording.frames[0].time;
  if (name === 'christmas') {
    const tunes = recording.tunes ?? {jingle:'polar-express-jingle-bells.wav', deck:'santa-enterprises-deck-the-halls.wav'};
    const names = Object.keys(tunes);
    tables.christmasTunes = Object.values(tunes);
    if (names.length > 16 || tables.christmasTunes.some(file => !/^[a-z0-9-]+\.wav$/.test(file)))
      throw Error('Invalid Christmas tune catalogue');
    tables.christmasCues = recording.cues.map(c => {
      const tune = names.indexOf(c.tune);
      if (tune < 0) throw Error('Unknown Christmas tune '+c.tune);
      return [c.ms, c.station, tune, Number(c.down), Number(c.stops)];
    });
    out.push('#define HEMEL_CHRISTMAS_RECORDING 1');
  }
  const changes = [],
    frames = [],
    previous = markers.map(() => [0, 0, '', 0]);
  let previousCards = '';
  for (const frame of recording.frames) {
    board.apply(frame);
    const projected = project(board, (svc) =>
      svc && recording.hemelCalls?.[svc.id]?.uid === svc.uid ? recording.hemelCalls[svc.id] : null,
    );
    const oldEnd = changes.length;
    projected.rows.forEach(([aspect, kind, head, ...info], i) => {
      const row = [aspect, kind, head, intern(details, detailIds, info)];
      if (row.every((value, j) => previous[i][j] === value)) return;
      previous[i] = row;
      changes.push([i, ...row]);
    });
    const ids = projected.cards.map((row) => intern(cards, cardIds, row));
    if (!frames.length || changes.length !== oldEnd || ids.join() !== previousCards)
      frames.push([Math.max(0, frame.time - start), changes.length, ids]);
    previousCards = ids.join();
  }
  tables[name + 'Duration'] = recording.frames.at(-1).time - start;
  array('Change', name + 'Changes', changes);
  array('Frame', name + 'Frames', frames);
  out.push(
    'static constexpr Recording ' +
      name +
      'Recording = {list(' +
      name +
      'Changes), list(' +
      name +
      'Frames), ' +
      (recording.frames.at(-1).time - start) +
      '};',
  );
}
array('Card', 'cards', cards);
array('Detail', 'details', details);
writeFileSync(process.argv[4], process.argv[5] === '--tables' ? JSON.stringify(tables) : out.join('\n') + '\n');

import {railMonitor} from './rail-monitor.mjs';
import {stationPrompt} from './panel/watch.mjs';
import {panelSettings, settingGroup, trainLabelControl} from './panel/settings.mjs';
import {mapGestures} from './panel/gestures.mjs';
import {corridorSpacing, placeRailSigns, railViewProjection} from './rail-spacing.mjs';
import {readSetting, saveSetting} from './panel/appearance.mjs';
import {bakerlooWorking, trainLabel} from './train-label.mjs';
import {drawHeadcode, drawSignalLamp, showHeadcode, showSignalAspect, trainWidth} from './rail-symbols.mjs';
import {
  Corridor,
  locateTrain,
  corridorTracks,
  withStationReports,
  berthDiagram,
  fitStationNames,
  junctionPathSlots,
  junctionReplayPoints,
} from '/rail.mjs';
import { createLiveFeed } from '/live.mjs';
import { optionalHemelStops, stationArrivals, isTrainCode, hemelBerths, hemelTrains, cardCandidates, cardRotation, schedulePath, readHemelSchedule, describeCard, stationName, operatorDescription } from '/hemel.mjs';
import { createFreightCategories } from './freight.mjs';

const $ = (id) => document.getElementById(id);
const panel = document.querySelector('.panel');
const viewLink = $('diagram-view');
const defaultDisplay = 'diagram';
function readDisplayMode() {
  const url = new URL(location.href);
  const only = (url.searchParams.get('display') ?? defaultDisplay) === 'diagram';
  document.documentElement.classList.toggle('diagram-only', only);
  const next = only ? 'dashboard' : 'diagram';
  if (next === defaultDisplay) url.searchParams.delete('display');
  else url.searchParams.set('display', next);
  viewLink.href = url.href;
  viewLink.textContent = only ? 'Show dashboard' : 'Expand map';
  viewLink.title = only ? 'Return to dashboard' : 'Open diagram-only view';
  viewLink.setAttribute('aria-label', viewLink.title);
  return only;
}
let diagramOnly = readDisplayMode();
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
const day = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const svgNS = 'http://www.w3.org/2000/svg';
let mode = 'live',
  playing = true,
  recording,
  replayStart,
  replayBoard,
  index = 0,
  cursor = 0,
  rate = 1;
const slotWidth = 64;
const baseWidth = 1140;
let viewportWidth = baseWidth, mapWidth = baseWidth, symbolScale = 1,
  verticalScale = 1;
let cardSpace, cardFrame;
let inspectedSignal = false;
let trainSelection = null;
let activeView = 'sector', requestedZoom = 0, zoom = 1, minZoom = 0;
let spacing, axis, spacingKey, centre, selection = 'R103:7';
const maxZoom = 4, railLeft = 103;
const railMidpoint = () => (railLeft + mapWidth - 4) / 2;
let lastDraw = '';
const request = async (path) => {
  if (globalThis.transportApp && path.startsWith('/data/')) return transportApp.json(path);
  const response = await fetch(path, { signal: AbortSignal.timeout(6000) });
  if (!response.ok) throw Error('Unavailable');
  return response.json();
};
const layout = await request('/data/corridor.json');
const arrivals = stationArrivals(layout);
const feed = createLiveFeed(layout, { freightCategories: createFreightCategories(), onFrame: arrivals.accept, onReset: arrivals.reset, abbeyEndpoint: new URL('/api/abbey-lookup', location.origin) });
let live = feed.snapshot();
const watford = layout.stations.find((s) => s.code === layout.junction.code);
const dc = layout.branches.find((b) => b.id === 'dc'),
  abbey = layout.branches.find((b) => b.id === 'abbey');
const diagram = berthDiagram(layout);
const home = diagram.columns.get('HML');
const junction = diagram.columns.get(watford.code);
const overview = (diagram.start + diagram.end) / 2;
const routeX = slot => (slot - diagram.start + 1.5) * slotWidth;
const routeSlot = x => x / slotWidth + diagram.start - 1.5;
const routeWidth = routeX(diagram.end + 1.5);
centre = home;
const markers = corridorTracks(layout).flatMap((track) =>
  track.berths.map((berth) => ({
    ...berth,
    track,
    // The Abbey station report and platform 11 berth can both be occupied.
    x: diagram.positions.get(berth.id) + (berth.kind === 'station-report' && berth.station === 'WFJ' ? 0.25 : 0),
  })),
);
const replayPoints = junctionReplayPoints(layout, diagram);
markers.push(...replayPoints);
const byBit = new Map(markers.filter((m) => m.bit).map((m) => [m.bit, m]));
const byBerth = new Map(markers.map((m) => [m.id, m]));
const hemel = hemelBerths(layout);
const state = () => withStationReports(mode === 'live' ? live : replayBoard);
const showBranches = () => activeView !== 'hemel';
const stationBands = {
  upper: layout.stations.filter(s => s.code === 'WFJ' || dc.stations.some(b => b.code === s.code)),
  main: layout.stations.filter(s => s.code !== 'WFJ' && !dc.stations.some(b => b.code === s.code)),
  dc: dc.stations.filter(s => !layout.stations.some(main => main.code === s.code)),
  abbey: abbey.stations.filter(s => !layout.stations.some(main => main.code === s.code)),
};
const optionalSign = s => optionalHemelStops.has(s.code) && s.code !== monitor.configuredStation;
function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function shape(parent, tag, attrs, text) {
  const el = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  if (text !== undefined) el.textContent = text;
  parent.append(el);
  return el;
}
function position(x) {
  return railMidpoint() + axis.project(routeX(x)) - axis.project(routeX(centre));
}
const inView = x => x >= railLeft && x <= mapWidth - 4;
function clampCentre() {
  if (!axis) return;
  const half = railMidpoint() - railLeft;
  const x = Math.max(half, Math.min(axis.width - half, axis.project(routeX(centre))));
  centre = routeSlot(axis.unproject(x));
}
function projectView() {
  ({minZoom, axis, zoom, scale: symbolScale} =
    railViewProjection(spacing, requestedZoom, viewportWidth, railLeft + 4, activeView === 'sector'));
  mapWidth = viewportWidth / symbolScale;
  clampCentre();
}
function saveView() {
  saveSetting('hemel.view', {view: activeView, zoom: requestedZoom, centre});
}
function preset(view, column) {
  activeView = view;
  centre = column ?? ({sector: overview, hemel: home, watford: junction})[view];
  requestedZoom = {sector: 0, hemel: 1, watford: 2}[view];
}
function selectView(view, column) {
  preset(view, column);
  render(true);
  saveView();
}
const popout = $('train-popout');
const drawing = $('drawing');
function positionPopout() {
  if (!popout.open || !trainSelection) return;
  const bounds = drawing.getBoundingClientRect();
  const marker = $('map').querySelector('[data-key="' + CSS.escape(trainSelection.berth) + '"]');
  const anchor = marker?.getBoundingClientRect();
  const cx = anchor ? anchor.left + anchor.width / 2 - bounds.left : bounds.width / 2;
  const cy = anchor ? anchor.top + anchor.height / 2 - bounds.top : bounds.height / 2;
  const dx = (anchor?.width ?? 0) / 2 + 8,
    dy = (anchor?.height ?? 0) / 2 + 8;
  const width = popout.offsetWidth,
    height = popout.offsetHeight,
    inset = 8;
  const right = cx + dx,
    left = cx - dx - width;
  let x = cx - width / 2,
    y = cy - height / 2;
  if (right + width <= bounds.width - inset) x = right;
  else if (left >= inset) x = left;
  else y = cy + dy + height <= bounds.height - inset ? cy + dy : cy - dy - height;
  popout.style.left = Math.max(inset, Math.min(bounds.width - width - inset, x)) + 'px';
  popout.style.top = Math.max(inset, Math.min(bounds.height - height - inset, y)) + 'px';
}
function closeTrain(restoreFocus = false) {
  if (!trainSelection && !popout.open) return;
  const key = trainSelection?.berth;
  trainSelection = null;
  if (popout.open) popout.close();
  render(true);
  if (restoreFocus)
    (document.querySelector('.marker[data-key="' + CSS.escape(key ?? '') + '"]') ?? $('open-settings')).focus({
      preventScroll: true,
    });
}
function select(key, trigger, shownHead) {
  const head = shownHead ?? state().values[key];
  if (byBerth.has(key) && head) {
    inspectedSignal = false;
    trainSelection = { head, berth: key, area: key.slice(0, 2) };
    if (!popout.open) popout.show();
    render(true);
    if (trigger.classList.contains('trainrow'))
      popout.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    $('close-train').focus({ preventScroll: true });
    return;
  }
  if (!byBit.has(key)) return;
  inspectedSignal = diagramOnly && !(inspectedSignal && selection === key);
  selection = key;
  closeTrain();
  render(true);
}
$('close-train').onclick = () => closeTrain(true);
function closeSignal(restoreFocus = false) {
  inspectedSignal = false;
  $('signal-readout').hidden = true;
  if (restoreFocus)
    (drawing.querySelector('.marker[data-key="' + CSS.escape(selection) + '"]') ?? $('open-settings')).focus({
      preventScroll: true,
    });
}
$('close-signal').onclick = () => closeSignal(true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && (popout.open || inspectedSignal)) {
    e.preventDefault();
    if (popout.open) closeTrain(true);
    else closeSignal(true);
  }
});
document.addEventListener('click', (e) => {
  if (
    (popout.open || inspectedSignal) &&
    !popout.contains(e.target) &&
    !e
      .composedPath()
      .some(
        (n) =>
          n.classList?.contains('marker') ||
          n.classList?.contains('trainrow') ||
          n.classList?.contains('diagram-tools') ||
          n.id === 'signal-readout' ||
          n.id === 'replaybar' ||
          n.classList?.contains('zoom'),
      )
  ) {
    closeTrain();
    if (inspectedSignal) closeSignal();
  }
});
function fresh(area) {
  if (area === 'AB') {
    const report = (mode !== 'live' ? replayBoard : live).abbey;
    return Boolean(report?.available && (mode !== 'live' || Date.now() - report.checked < 90000));
  }
  return mode !== 'live'
    ? Boolean(replayBoard.areaTimes[area])
    : live.areaStatus[area] === 'Live';
}
function visible(m) {
  return (!m.track.branch || showBranches()) && inView(position(m.x));
}
function activate(parent, xy, key, label) {
  const el = shape(parent, 'g', {
    transform: xy,
    class: 'marker',
    tabindex: 0,
    role: 'button',
    'aria-label': label,
    'data-key': key,
  });
  shape(el, 'title', {}, label);
  el.addEventListener('click', () => select(key, el));
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      select(key, el);
    }
  });
  return el;
}
function markerLocation(m) {
  if (m.kind === 'station-report' || m.kind === 'replay-point') return m.location;
  return (m.platform ? 'Platform ' + m.platform + ' · ' : '') + 'berth ' + m.id.slice(2);
}
// The camera owns the infrastructure. Feed updates own only these two SVG layers.
let signalLayer, trainLayer, markerPositions, world, initialOrigin, cameraKey, paintedWatch;
function addMarker(m, x, y, small) {
  const point = { m, x, y, small };
  markerPositions.push(point);
  if (!m.bit) return;
  const signal = activate(signalLayer, `translate(${x} ${y - (small ? 15 : 17)})`, m.bit, m.signal);
  point.signal = signal;
  point.ring = shape(signal, 'rect', {
    x: small ? -4 : -13, y: small ? -7 : -13, width: small ? 8 : 26,
    height: small ? 14 : 26, fill: 'transparent', class: 'ring', rx: 4,
  });
  point.lamp = drawSignalLamp(shape, signal, 0, 0, small);
  if (!small && !m.platform) point.caption = textAt(signalLayer, x, y + 22, m.signal, {'font-size':10, fill:'var(--board-muted)'});
}
function paintTraffic(values, services) {
  for (const point of markerPositions) {
    const {m, x, y, signal, small} = point;
    const area = m.id.slice(0, 2), current = fresh(area);
    if (signal) {
      const aspect = current && values[m.bit] || 'unknown';
      const selected = selection === m.bit || selection === m.id;
      if (point.aspect !== aspect) {
        point.aspect = aspect;
        const title = m.signal + ' · ' + m.track.name + ' · ' + aspect;
        signal.setAttribute('aria-label', title);
        signal.firstChild.textContent = title;
        showSignalAspect(point.lamp, aspect);
      }
      if (point.selected !== selected) {
        point.selected = selected;
        point.ring.setAttribute('stroke', selected && !small ? 'var(--selection)' : 'transparent');
        point.ring.setAttribute('stroke-dasharray', selected ? '3 2' : '');
        if (point.caption) point.caption.style.display = zoom >= 3 || selected ? '' : 'none';
      }
    }
    const head = values[m.id];
    if (!isTrainCode(head)) {
      if (point.train) { point.train.remove(); point.train = null; }
      continue;
    }
    const service = services[area + '/' + head];
    const tube = bakerlooWorking(m.id, head, service);
    const friendly = labels.friendly ? trainLabel(service, tube) : '';
    const followed = monitor.followedBerth === m.id;
    const selected = trainSelection?.head === head && trainSelection?.berth === m.id;
    const key = [head, friendly, tube?.[1], current, followed, selected].join('/');
    if (point.train && point.trainKey === key) continue;
    if (!point.train) {
      point.train = activate(trainLayer, `translate(${x} ${y})`, m.id, '');
      point.symbol = drawHeadcode(shape, point.train, 0, 0, trainWidth);
    }
    point.trainKey = key;
    const title = head + (tube ? ' · Bakerloo · ' + tube[1] : '') + ' · ' + m.track.name + ' · ' + markerLocation(m) + (followed ? ' · Following' : '');
    point.train.setAttribute('aria-label', title);
    point.train.firstChild.textContent = title;
    point.train.classList.toggle('followed', followed);
    point.symbol.badge.setAttribute('stroke', selected ? 'var(--marker-focus)' : 'none');
    showHeadcode(point.symbol, head, current ? 1 : 3, friendly);
  }
}

const laneY = (lane) => (64 + lane * 44) * verticalScale;
const routeColours = { dc: 'var(--route-dc)', abbey: 'var(--route-abbey)', bay: 'var(--route-bay)' };
const laneByPlatform = new Map(layout.junction.platforms.map((p, i) => [p.number, i + 1]));
function textAt(parent, x, y, text, attrs = {}) {
  return shape(
    parent,
    'text',
    { x, y, fill: 'var(--board-text)', 'font-size': 12, 'text-anchor': 'middle', ...attrs },
    text,
  );
}
const labelMeasure = document.createElement('canvas').getContext('2d');
const labelFont = getComputedStyle(panel).getPropertyValue('--sans');
const labelWidths = new Map();
function measureLabel(label, size) {
  const key = size + ' ' + label;
  if (!labelWidths.has(key)) {
    labelMeasure.font = '600 ' + size + 'px ' + labelFont;
    labelWidths.set(key, labelMeasure.measureText(label).width);
  }
  return labelWidths.get(key);
}
const signWidth = s => measureLabel(s.name, 15) + 8;
const orderedStations = stops => [...stops].sort((a, b) => diagram.columns.get(a.code) - diagram.columns.get(b.code));
function updateSpacing() {
  if (activeView !== spacingKey) {
    const boxes = [], spans = [];
    // Use the rendered symbol footprints to find the minimum width at normal size.
    // Strip coordinates identify features on the same track.
    const strip = m => m.track.branch ? berthLane(m) : 5 + layout.tracks.findIndex(t => t.id === m.track.id);
    for (const m of markers) if (m.bit && (!m.track.branch || showBranches())) {
      const small = activeView === 'sector', r = small ? 4 : 9;
      const y = strip(m) * 44 - (small ? 15 : 17);
      const halfHeight = small ? 7 : 8;
      boxes.push({x: routeX(m.x), left: -r, right: r, top: y - halfHeight, bottom: y + halfHeight});
    }
    for (const band of showBranches() ? Object.values(stationBands) : [layout.stations]) {
      const sorted = orderedStations(band.filter(s => !optionalHemelStops.has(s.code)));
      for (const [i, s] of sorted.entries()) {
        const x = routeX(diagram.columns.get(s.code)), r = signWidth(s) / 2;
        spans.push([0, x, r + 4], [x, routeWidth, r + 4]);
        if (i > 0) spans.push([routeX(diagram.columns.get(sorted[i-1].code)), x, 26]);
        for (let j = 0; j < i - 1; ++j) {
          const prev = sorted[j];
          spans.push([routeX(diagram.columns.get(prev.code)), x, signWidth(prev) / 2 + r + 6]);
        }
      }
    }
    for (const path of layout.junction.paths) if (showBranches()) {
      const slots = junctionPathSlots(diagram, path);
      for (let i = 1; i < slots.length; ++i) {
        const [a, y] = slots[i-1], [b, z] = slots[i];
        if (a !== b) spans.push([routeX(Math.min(a,b)), routeX(Math.max(a,b)), 10 + Math.abs(z-y)*12]);
      }
    }
    spacing = corridorSpacing(routeWidth, boxes, spans);
    spacingKey = activeView;
  }
}
function stationSigns(stations) {
  const signs = stations.map(station => {
    const column = diagram.columns.get(station.code);
    return {station, column, x: axis.project(routeX(column)), width: signWidth(station),
      label: station.name, size: 15, optional: optionalSign(station)};
  });
  const width = axis.width * symbolScale;
  const compact = signs.map(s => ({...s, x: s.x * symbolScale}));
  let placed = placeRailSigns(compact, width);
  if (!placed) {
    // A watched branch stop may be close to an endpoint. Move its plate
    // within its column using the same fitter as the narrow overview.
    const required = compact.filter(s => !s.optional);
    const fitted = fitStationNames(required, 4, width - 4, measureLabel);
    placed = placeRailSigns([...fitted.map(s => ({...s, x: s.labelX})), ...compact.filter(s => s.optional)], width);
    if (!placed) placed = fitted.map(s => ({...s, x: s.labelX}));
  }
  return placed.map(s => ({...s, x: s.x / symbolScale, width: s.width / symbolScale, size: s.size / symbolScale}));
}
function stationLabels(plot, signs, y, rowOffset) {
  const bounds = { top: Infinity, bottom: 0 };
  const rowStep = Math.sign(rowOffset) * Math.max(Math.abs(rowOffset), ...signs.map(s => s.size + 7 / symbolScale));
  for (const sign of signs) {
    const labelX = railMidpoint() + sign.x - initialOrigin;
    const baseline = y + sign.row * rowStep;
    stationLabel(plot, {...sign, labelX}, baseline);
    bounds.top = Math.min(bounds.top, baseline - sign.size);
    bounds.bottom = Math.max(bounds.bottom, baseline + 5);
  }
  return bounds;
}
function stationLabel(plot, { station, column, labelX, width, size, label }, y) {
  const name = station.name;
  const button = shape(plot, 'g', {
    class: 'station-target' + (station.code === monitor.watchedStation ? ' watched' : ''),
    role: 'button',
    tabindex: 0,
    'aria-label': name + ' station options' + (station.code === monitor.watchedStation ? ' · Watching' : ''),
    'data-station': station.code,
  });
  shape(button, 'title', {}, name + ' · ' + station.code);
  const visit = () => stationPrompt(name, station.code === monitor.configuredStation,
    () => monitor.watch(station.code === monitor.configuredStation ? '' : station.code), () => {
    if (station.code === 'WFJ' || station.code === 'HML')
      selectView(station.code === 'WFJ' ? 'watford' : 'hemel');
    else {
      centre = column; requestedZoom = 1.5;
      render(true); saveView();
    }
  });
  button.addEventListener('click', visit);
  button.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      visit();
    }
  });
  shape(button, 'rect', { x: labelX - width / 2, y: y - size, width, height: size + 5, rx: 3 });
  textAt(button, labelX, y, label, {
    fill: station.code === 'WFJ' ? 'var(--junction-label)' : 'var(--board-text)',
    style: 'font:600 ' + size + 'px var(--sans)',
  });
}
function berthLane(marker) {
  if (marker.lane !== undefined) return marker.lane;
  if (marker.platform) return laneByPlatform.get(marker.platform);
  if (marker.track.branch === 'abbey') return 10;
  if (marker.track.id === 'harrow') return 2.5;
  return marker.track.id === 'down' ? 2 : 3;
}
let branchLabels, upperBranchBound, branchWatch;
function paintBranchLabels() {
  branchLabels.replaceChildren();
  for (const branch of [dc, abbey]) {
    const isDC = branch === dc;
    const signs = stationSigns(stationBands[branch.id]);
    const labelled = new Set(signs.map(sign => sign.station.code));
    for (const s of branch.stations) {
      if (s.code === 'WFJ' || (optionalSign(s) && !labelled.has(s.code))) continue;
      const x = railMidpoint() + axis.project(routeX(diagram.columns.get(s.code))) - initialOrigin;
      for (const lane of isDC ? [2, 3] : [10]) {
        const y = laneY(lane) + 5;
        shape(branchLabels, 'line', {
          x1: x - 5,
          x2: x + 5,
          y1: y,
          y2: y,
          stroke: routeColours[branch.id],
          'stroke-width': 3,
        });
      }
    }
    const top = isDC
      ? Math.max(65 * verticalScale, upperBranchBound + 21 / symbolScale)
      : Math.max(laneY(10) + 41, 536 * verticalScale);
    stationLabels(branchLabels, signs, top, Math.max(22, (isDC ? 89 : 556) * verticalScale - top));
  }
}
function drawJunction(plot, upperLabelBottom) {
  const wx = position(junction);
  for (const path of layout.junction.paths) {
    const d = junctionPathSlots(diagram, path)
      .map(([slot, lane], i) => (i ? 'L' : 'M') + position(slot) + ' ' + laneY(lane))
      .join(' ');
    const el = shape(plot, 'path', {
      d,
      stroke: routeColours[path.route],
      'stroke-width': 2.3,
      fill: 'none',
      'stroke-linejoin': 'round',
      'data-connection': path.name,
    });
    shape(el, 'title', {}, path.name);
  }
  const approachX = position(junction - 1.7);
  if (zoom >= 1.35) {
    const x = approachX;
    textAt(plot, x, laneY(4.15), 'DC connection to P6', {
      'text-anchor': 'end',
      'font-size': 12,
      fill: routeColours.dc,
    });
    textAt(plot, x, laneY(9) + 13, 'Watford yard access', {
      'text-anchor': 'end',
      'font-size': 12,
      fill: routeColours.abbey,
    });
  }
  for (const [p, lane] of laneByPlatform) {
    const y = laneY(lane),
      colour = lane < 5 ? routeColours.dc : lane === 10 ? routeColours.abbey : 'var(--platform)';
    const group = shape(plot, 'g', { 'data-platform': p, 'aria-label': 'Watford Junction platform ' + p });
    shape(group, 'title', {}, 'Watford Junction · platform ' + p);
    shape(group, 'line', {
      x1: position(junction - 0.75),
      x2: position(junction + 0.75),
      y1: y + 6,
      y2: y + 6,
      stroke: colour,
      'stroke-width': 4,
    });
    // The Abbey signal sits directly below P10 at the station centre.
    textAt(group, p === '10' ? wx - 8 : wx, y + 22, 'P' + p, {
      'text-anchor': p === '10' ? 'end' : 'middle',
      'font-size': 15,
      'font-weight': 700,
      fill: colour,
    });
    if (lane <= 4 || p === '10') {
      const end = position(junction + 1);
      shape(group, 'line', { x1: end, x2: end, y1: y - 4, y2: y + 4, stroke: colour, 'stroke-width': 2 });
    }
  }
  const end = position(diagram.abbeyEnd);
  shape(plot, 'line', {
    x1: end,
    x2: end,
    y1: laneY(10) - 4,
    y2: laneY(10) + 4,
    stroke: routeColours.abbey,
    'stroke-width': 2,
  });
  for (const marker of markers) {
    if (!marker.track.branch) continue;
    const x = position(marker.x),
      y = laneY(berthLane(marker));
    addMarker(marker, x, y, activeView !== 'watford');
  }
  upperBranchBound = upperLabelBottom;
  branchLabels = shape(plot, 'g', {});
  paintBranchLabels();
  branchWatch = monitor.configuredStation;
}
function drawMap(values, services) {
  const svg = $('map'),
    focusKey = document.activeElement?.dataset.key,
    focusStation = document.activeElement?.dataset.station;
  const merged = showBranches(),
    naturalHeight = merged ? 592 : 368;
  let height = naturalHeight;
  viewportWidth = baseWidth;
  if (diagramOnly) {
    const { clientWidth: w, clientHeight: h } = drawing;
    if (w > 0 && h > 0) {
      // Reflow the track coordinates along both axes. A uniform SVG scale
      // keeps the lettering, signal circles and train badges in proportion.
      // On phones, give names and train badges more of the available width.
      const designWidth = w < 600 ? 460 : 840;
      const scale = Math.min(w / designWidth, h / (naturalHeight * 0.82), 1.5);
      viewportWidth = w / scale;
      height = h / scale;
    }
  }
  const key = [activeView, requestedZoom, viewportWidth, height].join('/');
  if (key !== cameraKey) {
    updateSpacing();
    projectView();
    height /= symbolScale;
    verticalScale = height / naturalHeight;
    buildDiagram(svg, merged, height);
    cameraKey = key;
  }
  clampCentre();
  const shift = initialOrigin - axis.project(routeX(centre));
  if (world.shift !== shift) {
    world.setAttribute('transform', `translate(${shift} 0)`);
    world.shift = shift;
  }
  if (merged && branchWatch !== monitor.configuredStation) {
    branchWatch = monitor.configuredStation;
    paintBranchLabels();
  }
  if (paintedWatch !== monitor.watchedStation) {
    paintedWatch = monitor.watchedStation;
    for (const band of world.querySelectorAll('[data-station-band]'))
      band.setAttribute('stroke', band.dataset.stationBand === paintedWatch ? 'var(--hemel-band)' : band.dataset.ink);
    for (const target of world.querySelectorAll('.station-target')) {
      const watching = target.dataset.station === paintedWatch;
      target.classList.toggle('watched', watching);
      target.setAttribute('aria-label', target.querySelector('title').textContent.split(' · ')[0] + ' station options' + (watching ? ' · Watching' : ''));
    }
  }
  paintTraffic(values, services);
  if (focusKey && document.activeElement === document.body)
    svg.querySelector('[data-key="' + CSS.escape(focusKey) + '"]')?.focus({preventScroll:true});
  else if (focusStation && document.activeElement === document.body)
    (svg.querySelector('[data-station="' + CSS.escape(focusStation) + '"]') ?? svg).focus({preventScroll:true});
  const fanEnd = position(junction + 1);
  cardSpace.left = merged && fanEnd < mapWidth - 160 ? Math.max(8, fanEnd + 10) : 8;
  cardSpace.slow.top = (merged ? laneY(8) : 295 * verticalScale) + (zoom >= 3 || inspectedSignal ? 26 : 15);
  queueCardPosition();
  updateBranchStatus(merged);
}
function buildDiagram(svg, merged, height) {
  initialOrigin = axis.project(routeX(centre));
  paintedWatch = null;
  markerPositions = [];
  svg.setAttribute('viewBox', '0 0 ' + mapWidth + ' ' + height);
  svg.replaceChildren();
  const defs = shape(svg, 'defs', {});
  shape(shape(defs, 'clipPath', { id: 'plot' }), 'rect', { x: 103, y: 0, width: mapWidth - 104, height });
  world = shape(shape(svg, 'g', { 'clip-path': 'url(#plot)' }), 'g', {});
  const plot = shape(world, 'g', {'data-layer':'infrastructure'});
  signalLayer = shape(world, 'g', {'data-layer':'signals'});
  trainLayer = shape(world, 'g', {'data-layer':'trains'});
  const stations = layout.stations;
  if (merged) for (const branch of [dc, abbey]) {
    for (const stop of stationBands[branch.id]) {
      const x = position(diagram.columns.get(stop.code)), isDC = branch === dc;
      shape(plot, 'line', {x1:x, x2:x, y1:laneY(isDC ? 2 : 10)-20, y2:laneY(isDC ? 3 : 10)+20,
        stroke:'none', 'data-ink':'none', 'stroke-width':24, 'data-station-band':stop.code, 'pointer-events':'none'});
    }
  }
  const mainY = (i) => (merged ? laneY(5 + i) : (97 + i * 66) * verticalScale);
  for (const s of stations) {
    const column = diagram.columns.get(s.code);
    const atJunction = merged && s.code === watford.code;
    const sharedDC = merged && dc.stations.some((stop) => stop.code === s.code);
    const top = atJunction ? 50 * verticalScale : (sharedDC ? laneY(2) : mainY(0)) - 26;
    const bottom = atJunction ? laneY(10) + 24 : mainY(3) + 24;
    const d = 'M' + position(column) + ' ' + top + 'V' + bottom;
    shape(plot, 'path', {
      d,
      fill: 'none',
      stroke: s.code === monitor.watchedStation ? 'var(--hemel-band)'
        : atJunction ? 'var(--junction-band)' : 'var(--station-band)',
      'data-ink': atJunction ? 'var(--junction-band)' : 'var(--station-band)',
      'data-station-band': s.code,
      'stroke-width': atJunction ? position(junction + 0.75) - position(junction - 0.75) : 24,
      'stroke-linejoin': 'round',
      'pointer-events': 'none',
    });
    shape(plot, 'path', {
      d,
      fill: 'none',
      stroke: atJunction ? 'var(--junction-guide)' : 'var(--station-guide)',
      'stroke-dasharray': '2 6',
      'pointer-events': 'none',
    });
  }
  const upperNames = stationLabels(plot, stationSigns(merged ? stationBands.upper : layout.stations), 20 * verticalScale, Math.max(22, 21 * verticalScale));
  // Keep both label rows above the Down Fast signal hit targets. A crowded
  // second row grows away from the track, even on a short display.
  const signalHitTop = mainY(0) - (activeView === 'sector' ? 22 : 30);
  const wcmlNames = stationLabels(plot, merged ? stationSigns(stationBands.main) : [], signalHitTop - 9, -22);
  // These are empty regions in the existing track geometry, in SVG units.
  // Cards use the right of the junction fan whenever that part of the map is visible.
  cardSpace = {
    fast: {
      top: upperNames.bottom + 4,
      bottom: Math.min(wcmlNames.top, signalHitTop) - 5,
      aboveNames: merged ? null : upperNames.top,
    },
    slow: {
      bottom: merged ? laneY(10) - 13 : height - 5,
    },
  };
  for (const [i, t] of layout.tracks.entries()) {
    const y = mainY(i);
    textAt(svg, 17, y - 1, t.name, { 'text-anchor': 'start' });
    textAt(svg, 17, y + 14, t.direction === 1 ? '→ Down' : '← Up', {
      'text-anchor': 'start',
      'font-size': 10,
      fill: 'var(--board-muted)',
    });
    shape(plot, 'line', {
      x1: position(diagram.main[i].start),
      x2: position(diagram.main[i].end),
      y1: y,
      y2: y,
      stroke: 'var(--rail)',
      'stroke-width': 2,
      'data-track': t.name,
    });
    for (const s of stations) {
      if (merged && s.code === 'WFJ') continue;
      const x = position(diagram.columns.get(s.code));
      shape(plot, 'line', {
        x1: x - 11,
        x2: x + 11,
        y1: y + 6,
        y2: y + 6,
        stroke: 'var(--platform)',
        'stroke-width': 3.5,
      });
    }
    for (const berth of t.berths) {
      const m = byBerth.get(berth.id);
      const x = position(m.x);
      addMarker(m, x, y, activeView === 'sector');
    }
  }
  if (merged) {
    drawJunction(plot, upperNames.bottom);
    for (const [lane, label, colour] of [
      [1, 'Watford DC', routeColours.dc],
      [2, '→ Down DC', routeColours.dc],
      [3, '← Up DC', routeColours.dc],
      [9, 'Bay', routeColours.bay],
      [10, 'Abbey line', routeColours.abbey],
    ]) {
      textAt(svg, 17, laneY(lane) + 3, label, { 'text-anchor': 'start', fill: colour, 'font-size': 12 });
    }
  }
  const y = height - 13;
  textAt(svg, 109, y, '← LONDON EUSTON', {
    'text-anchor': 'start',
    'font-size': 10,
    fill: 'var(--board-muted)',
  });
  textAt(svg, mapWidth - 15, y, 'MILTON KEYNES →', {
    'text-anchor': 'end',
    'font-size': 10,
    fill: 'var(--board-muted)',
  });

  for (const button of document.querySelectorAll('[data-zoom]')) {
    if (button.dataset.zoom === 'reset') button.textContent = Math.round(zoom * 100) + '%';
    if (button.dataset.zoom === 'out') button.disabled = zoom <= minZoom;
    if (button.dataset.zoom === 'in') button.disabled = zoom >= maxZoom;
  }
  for (const [id, view] of [['sector','sector'],['home','hemel'],['junction','watford']])
    $(id).setAttribute('aria-pressed', String(activeView === view));
  const target = new URL(viewLink.href);
  if (activeView !== 'sector') target.searchParams.set('view', activeView);
  else target.searchParams.delete('view');
  viewLink.href = target.href;
  $('extent').textContent = activeView === 'hemel' ? 'Hemel Hempstead · Four running lines'
    : activeView === 'watford' ? 'Watford Junction · DC, main-line and Abbey platforms'
    : '15 rail miles each way · WCML, Watford DC & Abbey line';
}
function updateBranchStatus(merged) {
  const reports = (mode === 'live' ? live : replayBoard).abbey;
  $('branch-status').hidden = !merged;
  $('branch-status').textContent =
    mode !== 'live' && !reports
      ? 'Abbey station reports were not captured in this recording.'
      : !fresh('AB')
        ? 'Abbey station reports unavailable · showing any last-known reports.'
        : reports?.reports.length
          ? 'Abbey markers show the last reported station call.'
          : 'Awaiting the next Abbey station report.';

}

$('follow-train').onclick = () => {
  if (!trainSelection) return;
  const {current, service} = locateTrain(trainSelection, markers, state());
  if (!current || !isTrainCode(trainSelection.head)) return;
  monitor.follow(trainSelection.berth, trainSelection.head, service);
  closeTrain();
};
function trainDetails(board) {
  const t = trainSelection;
  const { marker: m, current, service, ambiguous } = locateTrain(t, markers, board);
  const tube = !ambiguous && bakerlooWorking(m.id, t.head, service);
  const train = isTrainCode(t.head);
  $('popout-headcode').textContent = t.head;
  $('popout-title').textContent = service
    ? stationName(service.origin) + ' → ' + stationName(service.destination)
    : tube ? tube[1] : train ? 'Train service' : 'Signalling description';
  const follow = $('follow-train');
  if ((!current || !train) && document.activeElement === follow) $('close-train').focus({preventScroll: true});
  follow.hidden = !current || !train;
  $('train-times').hidden = $('train-operator').hidden = $('train-schedule').hidden = !service;
  $('train-note').hidden = Boolean(service);
  if (service) {
    const hhmm = s => s && /^\d{4}H?$/.test(s)
      ? s.slice(0, 2) + ':' + s.slice(2, 4) + (s.endsWith('H') ? '½' : '') : '—';
    $('train-operator').textContent = operatorDescription(service) || 'Unknown operator';
    $('train-booked').textContent = hhmm(service.departure) + ' → ' + hhmm(service.arrival);
    $('train-running').textContent = Number.isFinite(service.delay)
      ? service.delay === 0 ? 'On time' : Math.abs(service.delay) + ' min ' + (service.delay > 0 ? 'late' : 'early')
      : 'Timing unavailable';
    $('train-schedule').textContent = 'Schedule UID ' + (service.uid || '—');
  } else {
    $('train-note').textContent = ambiguous ? 'Several services share this headcode here.'
      : tube ? 'Bakerloo line · Train ' + t.head.slice(1)
      : train ? 'Service details unavailable for this description.' : 'Operational code reported by the train describer.';
  }
  if (service?.action) {
    const stop = abbey.stations.find(s => s.code === service.station);
    $('train-location').textContent = (fresh('AB') ? 'Last station report' : 'Last known station report') +
      ' · ' + (service.action === 'departed' ? 'Departed ' : 'Arrived at ') + (stop?.name || service.station) +
      (service.at ? ' at ' + service.at : '');
  } else {
    const condition = !fresh(t.area) ? 'Last known' : current ? 'Current' : 'Last seen';
    $('train-location').textContent = condition + ' · ' + m.track.name + ' · ' + markerLocation(m) + ' · ' + t.area;
  }
}
const activeSchedules = new Map();
const rotateCard = { fast: cardRotation(), slow: cardRotation() };

function queueCardPosition() {
  if (cardFrame) return;
  cardFrame = requestAnimationFrame(() => {
    cardFrame = null;
    if (!cardSpace) return;
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const unit = matrix.a;
    const bounds = drawing.getBoundingClientRect();
    const offsetX = matrix.e - bounds.left, offsetY = matrix.f - bounds.top;
    const left = offsetX + cardSpace.left * unit;
    const available = drawing.clientWidth - left - 4;
    if (available <= 0 || !unit) return;
    for (const line of ['fast', 'slow']) {
      const card = $('hemel-' + line);
      if (card.hidden) continue;
      const slot = cardSpace[line];
      let top = offsetY + slot.top * unit, bottom = offsetY + slot.bottom * unit;
      // A narrow dashboard can have spare space above the close-up's station names.
      if (Number.isFinite(slot.aboveNames) && offsetY + slot.aboveNames * unit - 8 > bottom - top) {
        top = 4;
        bottom = offsetY + slot.aboveNames * unit - 4;
      }
      const compact = bottom - top < 56;
      card.classList.toggle('compact', compact);
      card.style.maxWidth = (compact ? Math.max(370, Math.min(455, available)) : Math.max(275, Math.min(330, available))) + 'px';
      const w = card.offsetWidth, h = card.offsetHeight;
      const scale = Math.min(1, available / w, (bottom - top) / h);
      const x = drawing.clientWidth - w * scale - 4;
      card.style.left = x + 'px';
      card.style.top = (line === 'fast' ? bottom - h * scale : top) + 'px';
      card.style.transform = 'scale(' + scale + ')';
    }
  });
}

function scheduleFor(service, canRequest) {
  if (!service) return null;
  if (mode !== 'live' && recording.hemelCalls) {
    const archived = recording.hemelCalls[service.id];
    return archived?.uid === service.uid ? archived : null;
  }
  const path = schedulePath(service, mode !== 'live' ? cursor : undefined);
  if (!path) return null;
  const key = mode + '/' + service.id + path;
  let entry = activeSchedules.get(key);
  if (!entry) {
    if (!canRequest) return null;
    entry = { call: null, retryAt: 0 };
    activeSchedules.set(key, entry);
  }
  entry.lastUsed = Date.now();
  if (canRequest && !document.hidden && entry.lastUsed >= entry.retryAt) {
    entry.retryAt = Infinity;
    const replay = mode !== 'live';
    fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(9000) })
      .then(async (response) => response.ok ? readHemelSchedule(await response.text(), service, path) : null)
      .then((call) => {
        if (call) entry.call = replay && call.booked ? { booked: call.booked } : call;
      })
      .catch(() => {})
      .finally(() => {
        if (!entry.call || (!replay && entry.call.booked && !Number.isFinite(entry.call.delay))) {
          entry.retryAt = Date.now() + 45000;
        }
        if (activeSchedules.get(key) === entry && !document.hidden) updateHemelCards(state());
      });
  }
  return entry.call ?? (entry.retryAt === Infinity ? { pending: true } : null);
}

function updateHemelCards(board) {
  const groups = monitor.hemel && fresh('R1') ? hemelTrains(hemel, board, fresh) : { fast: [], slow: [] };
  for (const [line, trains] of Object.entries(groups)) {
    const card = $('hemel-' + line);
    const train = rotateCard[line](cardCandidates(trains, scheduleFor), performance.now());
    card.hidden = !train;
    if (!train) continue;
    const { head, route, company, context, timing } = describeCard(train);
    const signature = JSON.stringify([head, route, company, context, timing]);
    if (card.dataset.signature === signature) continue;
    card.dataset.signature = signature;
    const heading = node('div', undefined, 'card-heading');
    heading.append(node('b', head, 'headcode'), node('span', context, 'context'));
    const running = node('div', undefined, 'card-running');
    if (company) running.append(company + ' · ');
    running.append(node('b', timing));
    card.replaceChildren(heading, node('strong', route, 'card-route'), running);
    queueCardPosition();
  }
  const expiry = Date.now() - 15 * 60000;
  for (const [key, entry] of activeSchedules) if (entry.lastUsed < expiry) activeSchedules.delete(key);
}
let markerPressed = false;
document.addEventListener(
  'pointerdown',
  (e) => {
    markerPressed = Boolean(e.target.closest?.('.marker,.trainrow'));
  },
  true,
);
for (const event of ['pointerup', 'pointercancel'])
  window.addEventListener(
    event,
    () => {
      markerPressed = false;
    },
    true,
  );
function render(force = false) {
  if (markerPressed && !force) return;
  const board = state(),
    stale = mode === 'live' && !['Live', 'Partial'].includes(board.status);
  monitor.update(board);
  updateHemelCards(board);
  if (mode === 'live') {
    const incoming = arrivals.take(fresh('R1'), Date.now(), head => scheduleFor(board.services['R1/' + head], false)?.booked);
    if (monitor.hemel) for (const d of incoming) settings.sound.play(d.toUpperCase() === 'D', d === d.toLowerCase());
  }
  const label = mode === 'preview' ? (navigator.onLine ? 'Replay · awaiting live' : 'Offline replay')
    : mode === 'replay' ? (recording.loop ? recording.source : 'Recorded replay') : board.status;
  $('status').textContent = label;
  $('indicator').className = mode !== 'live' ? 'replay' : label === 'Live' ? 'live' : '';
  const shownTime = mode !== 'live' ? cursor : board.observed;
  $('asof').textContent = shownTime
    ? (mode !== 'live' ? day.format(shownTime) + ' · ' : '') + clock.format(shownTime)
    : '';
  $('areas').textContent = layout.areas
    .map(
      (area) =>
        area +
        ' ' +
        (mode !== 'live'
          ? board.areaTimes[area]
            ? 'recorded'
            : 'unrecorded'
          : board.areaStatus[area]),
    )
    .join(' · ');
  $('notice').textContent =
    mode === 'live' && stale
      ? board.observed
        ? 'Waiting for fresh sector observations. Any train labels show the last known position.'
        : 'Waiting for the public feed. You can also open the recorded replay.'
      : mode === 'live' && board.status === 'Partial'
        ? 'Partial live coverage · check feed status for each area.'
        : mode !== 'live' && showBranches() && !board.areaTimes.WJ
          ? 'Recorded coverage is Rugby R1. Watford WJ has no observations in this sample.'
          : '';
  const signature = JSON.stringify([
    board.values,
    board.events[0],
    selection,
    trainSelection?.head,
    monitor.watchedStation,
    monitor.followedBerth,
    board.services,
    mode,
    stale,
    board.areaStatus,
    board.abbey,
  ]);
  if (!force && signature === lastDraw) return;
  lastDraw = signature;
  if (trainSelection) trainDetails(board);
  drawMap(board.values, board.services);
  positionPopout();
  {
    const m = byBit.get(selection) || byBerth.get(selection);
    const status = !fresh(m.id.slice(0, 2)) ? 'unknown' : (board.values[m.bit] ?? 'unknown');
    const indication =
      status === 'off'
        ? 'off (less restrictive)'
        : status === 'on'
          ? 'on (most restrictive)'
          : 'indication unknown';
    $('signal-readout').hidden = !inspectedSignal;
    if (inspectedSignal)
      $('signal-indication').textContent = m.signal + ' · ' + m.track.name + ' · ' + indication;
    $('inspection').replaceChildren(
      node('strong', m.signal + ' · ' + m.track.name),
      ' — ',
      indication,
      node('div', 'Berth ' + m.id.slice(2) + '  /  Signal bit ' + m.bit, 'detail'),
    );
  }
  const active = markers.filter((b) => board.values[b.id] && visible(b));
  const reports = active.filter((m) => m.kind === 'station-report').length;
  const berths = active.length - reports;
  $('count').textContent =
    berths +
    ' occupied ' +
    (berths === 1 ? 'berth' : 'berths') +
    (reports ? ' · ' + reports + ' station ' + (reports === 1 ? 'report' : 'reports') : '');
  const list = $('trains');
  list.replaceChildren();
  if (!active.length)
    list.append(
      node('p', stale ? 'Awaiting current positions.' : 'No descriptions in the mapped berths.', 'empty'),
    );
  for (const b of active) {
    const row = node('button', undefined, 'trainrow');
    row.append(
      node('span', board.values[b.id], 'traincode'),
      node('span', b.track.name),
      node('span', markerLocation(b), 'detail'),
    );
    row.onclick = () => select(b.id, row, board.values[b.id]);
    list.append(row);
  }
  const log = $('events');
  log.replaceChildren();
  const localEvents = board.events.filter((e) => {
    const m = byBit.get(e.key) || byBerth.get(e.key);
    return m && visible(m);
  });
  if (!localEvents.length) log.append(node('li', 'Waiting for the next change.', 'empty'));
  for (const event of localEvents.slice(0, 18)) {
    const row = node('li', undefined, 'eventrow');
    let summary = event.label + ' · ' + (event.value ?? 'unknown');
    if (event.kind === 'berth')
      summary = event.value
        ? event.value + ' entered ' + event.label
        : (event.before || 'Description') + ' left ' + event.label;
    row.append(
      node('time', clock.format(event.time), 'time'),
      node('span', summary),
      node('span', event.track, 'detail'),
    );
    log.append(row);
  }
}
function syncLiveFeed() {
  if (mode !== 'replay' && !document.hidden && navigator.onLine) feed.start();
  else feed.stop();
  live = feed.snapshot();
  if (mode === 'live') render();
}
const christmasSample = '/data/christmas-replay.json';
const snowfall = $('christmas-snow');
function showChristmasSnow(active) {
  snowfall.hidden = !active;
  if (!active) return;
  snowfall.classList.remove('paused');
  if (snowfall.childElementCount) return;
  for (let i = 0; i < 30; ++i) {
    const flake = document.createElement('span');
    flake.textContent = '❄︎';
    flake.style.left = (i * 37 % 101) + '%';
    flake.style.fontSize = (8 + i * 3 % 9) + 'px';
    flake.style.setProperty('--drift', (i * 17 % 61 - 30) + 'px');
    const seconds = 12 + i * 5 % 11;
    flake.style.animationDuration = seconds + 's';
    flake.style.animationDelay = -(i * 43 % 101) / 101 * seconds + 's';
    snowfall.append(flake);
  }
}
// Recordings from Hemel 0.9.7 predate the tune catalogue.
const legacyTunes = {
  jingle: 'polar-express-jingle-bells.wav',
  deck: 'santa-enterprises-deck-the-halls.wav',
};
function seek(time, sound = false) {
  if (!sound) settings.sound.stopReplay();
  if (sound && mode === 'replay' && recording.cues && time - cursor <= 3500 * rate) {
    const tunes = recording.tunes || legacyTunes;
    const cue = recording.cues.find(c => c.ms > cursor - replayStart && c.ms <= time - replayStart &&
      c.station === monitor.watchedStation && Object.hasOwn(tunes, c.tune));
    if (cue && /^[a-z0-9-]+\.wav$/.test(tunes[cue.tune]))
      settings.sound.play(cue.down, cue.stops, '../data/'+tunes[cue.tune]);
  }
  if (!replayBoard || time < cursor) {
    replayBoard = new Corridor(layout, undefined, replayPoints);
    index = 0;
    if (trainSelection) {
      if (popout.open) popout.close();
      trainSelection = null;
      selection = 'R103:7';
    }
  }
  cursor = time;
  while (index < recording.frames.length && recording.frames[index].time <= cursor)
    replayBoard.apply(recording.frames[index++]);
  $('scrub').value = cursor - replayStart;
  const seconds = Math.floor(Number($('scrub').value) / 1000);
  $('elapsed').textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  render();
}
const recordings = new Map();
let modeRequest = 0;
let activeSource = 'live';
const quickSource = $('quick-source');
quickSource.onchange = () => {
  if (quickSource.value === 'live') switchMode('live');
  else {
    $('sample').value = quickSource.value;
    switchMode('replay', true);
  }
};
async function switchMode(next, fitRecording = false) {
  const requestId = ++modeRequest;
  if (next !== 'live') {
    const sample = $('sample').value;
    try {
      if (!recordings.has(sample)) recordings.set(sample, await request(sample));
    } catch {
      if (requestId === modeRequest) {
        quickSource.value = activeSource;
        if (activeSource !== 'live') $('sample').value = activeSource;
        $('notice').textContent = 'The recorded sample could not be loaded.';
      }
      return;
    }
    if (requestId !== modeRequest) return;
    recording = recordings.get(sample);
    replayStart = recording.startTime ?? recording.frames[0].time;
    if (fitRecording) {
      const watfordSample = sample.includes('watford'), hemelSample = sample.includes('/hemel-');
      preset(watfordSample ? 'watford' : hemelSample ? 'hemel' : 'sector');
      saveView();
    }
  }
  if (requestId !== modeRequest) return;
  settings.sound.stopReplay();
  const christmas = next === 'replay' && $('sample').value === christmasSample;
  showChristmasSnow(christmas);
  if (next !== 'preview') saveSetting('hemel.christmas', christmas);
  monitor.reset();
  mode = next;
  activeSource = next === 'replay' ? $('sample').value : 'live';
  quickSource.value = activeSource;
  inspectedSignal = false;
  if (popout.open) popout.close();
  trainSelection = null;
  selection = 'R103:7';
  for (const name of ['live', 'replay']) $(name).setAttribute('aria-pressed', String(name === (mode === 'replay' ? 'replay' : 'live')));
  $('replaybar').hidden = mode !== 'replay';
  if (mode !== 'live') {
    $('scrub').max = recording.frames.at(-1).time - replayStart;
    replayBoard = null;
    playing = true;
    $('run').textContent = 'Pause';
    seek(replayStart);
  }
  syncLiveFeed();
  render(true);
}
$('live').onclick = () => switchMode('live');
$('replay').onclick = () => switchMode('replay');
$('sample').onchange = () => switchMode('replay', true);
$('run').onclick = () => {
  if (cursor >= recording.frames.at(-1).time) seek(replayStart);
  playing = !playing;
  snowfall.classList.toggle('paused', !playing);
  if (!playing) settings.sound.stopReplay();
  $('run').textContent = playing ? 'Pause' : 'Play';
};
$('scrub').oninput = (e) => seek(replayStart + Number(e.target.value));
$('speed').onchange = (e) => {
  rate = Number(e.target.value);
};
let previous = performance.now();
setInterval(() => {
  const now = performance.now(),
    dt = now - previous;
  previous = now;
  if (mode === 'live' || !playing || !recording) return;
  const end = recording.frames.at(-1).time;
  seek(Math.min(end, cursor + dt * rate), true);
  if (cursor >= end) {
    if (mode === 'preview' || recording.loop) seek(replayStart);
    else {playing = false; $('run').textContent = 'Play again';}
  }
}, 250);
$('sector').onclick = () => selectView('sector');
$('junction').onclick = () => selectView('watford');
$('home').onclick = () => selectView('hemel');
const svg = $('map');
function cameraUnitsPerPixel() {
  // Several pointer moves may arrive before the next painted SVG viewBox.
  return mapWidth / svg.viewBox.baseVal.width / svg.getScreenCTM().a;
}
function svgX(clientX) {
  if (clientX == null) return railMidpoint();
  return Math.max(railLeft, Math.min(mapWidth - 4, (clientX - svg.getScreenCTM().e) * cameraUnitsPerPixel()));
}
let paintRequest, saveTimer;
function paintCamera() {
  if (!paintRequest) paintRequest = requestAnimationFrame(() => {
    paintRequest = null;
    render(true);
  });
}
function zoomAt(next, from, to = from) {
  if (!axis) return;
  const world = axis.unproject(axis.project(routeX(centre)) + svgX(from) - railMidpoint());
  requestedZoom = next <= minZoom ? 0 : Math.min(maxZoom, next);
  projectView();
  centre = routeSlot(axis.unproject(axis.project(world) - svgX(to) + railMidpoint()));
  clampCentre();
  paintCamera();
}
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveView, 150);
}
window.addEventListener('pagehide', saveView);
function zoomAction(action) {
  zoomAt(action === 'reset' ? 1 : action === 'out' ? zoom / 1.25 : zoom * 1.25);
  saveView();
}
for (const button of document.querySelectorAll('[data-zoom]'))
  button.onclick = () => zoomAction(button.dataset.zoom);
// Desktop WebKit can report a trackpad pinch as a GestureEvent. Touchscreens
// already provide both contacts through mapGestures.
let trackpadGesture;
if (!navigator.maxTouchPoints) {
  svg.addEventListener('gesturestart', e => {
    e.preventDefault();
    trackpadGesture = {scale: 1, x: e.clientX};
  }, {passive: false});
  window.addEventListener('gesturechange', e => {
    if (!trackpadGesture || !(e.scale > 0)) return;
    e.preventDefault();
    zoomAt(zoom * e.scale / trackpadGesture.scale, trackpadGesture.x, e.clientX);
    trackpadGesture = {scale: e.scale, x: e.clientX};
  }, {passive: false});
  window.addEventListener('gestureend', e => {
    if (!trackpadGesture) return;
    e.preventDefault();
    trackpadGesture = null;
    saveView();
  }, {passive: false});
}
svg.addEventListener('wheel', e => {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  if (trackpadGesture) return;
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? svg.clientHeight : 1;
  zoomAt(zoom * Math.exp(-e.deltaY * unit * 0.006), e.clientX);
  saveSoon();
}, {passive: false});
svg.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const action = {'+': 'in', '=': 'in', '-': 'out', '0': 'reset'}[e.key];
  if (action) { e.preventDefault(); zoomAction(action); }
});
mapGestures(svg, {
  drag(from, to) {
    if (!axis) return;
    const dx = (to.x - from.x) * cameraUnitsPerPixel();
    centre = routeSlot(axis.unproject(axis.project(routeX(centre)) - dx));
    clampCentre(); paintCamera();
  },
  pinch(from, to) {
    if (!axis || !(to.span > 0)) return false;
    zoomAt(zoom * to.span / from.span, from.x, to.x);
    return true;
  },
  finish: saveView,
});
function updateDisplay() {
  diagramOnly = readDisplayMode();
  if (!diagramOnly && document.fullscreenElement === document.documentElement)
    document.exitFullscreen().catch(() => {});
  closeSignal();
  render(true);
}
viewLink.addEventListener('click', (event) => {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (
    !diagramOnly &&
    document.fullscreenEnabled &&
    matchMedia('(display-mode: browser) and (pointer: coarse)').matches
  ) {
    // Browsers require a user gesture. The diagram view also works if they decline.
    document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  }
  history.pushState(null, '', viewLink.href);
  settings.close();
  updateDisplay();
});
window.addEventListener('popstate', updateDisplay);
let initialTheme = 'dark';
try { if (localStorage.getItem('traintimes.diagramTheme') === 'light') initialTheme = 'light'; } catch {}
const labels = trainLabelControl(() => render(true));
function followColumn(column) {
  if (!Number.isFinite(column)) return;
  const before=centre;
  centre=column; clampCentre();
  if(centre!==before) lastDraw='';
}
const monitor=railMonitor({id:'hemel',layout,host:drawing,ids:[...byBerth.keys()],defaultStation:'HML',
  live:()=>mode==='live',fresh,play:{mode:()=>settings.sound.mode,sound:(down,stop)=>settings.sound.play(down,stop)},
  focus: key => {
    const m = byBerth.get(key);
    if (m?.track.branch && !showBranches()) { preset('sector', m.x); lastDraw = ''; }
    followColumn(m?.x);
  }, stationFocus: s => {
    if (s && !showBranches() && !layout.stations.some(stop => stop.code === s.id)) preset('sector');
    followColumn(diagram.columns.get(s?.id));
  },
  draw:()=>render(true)});
const settings = panelSettings({
  id:'hemel', name:'Hemel rail monitor', toolbar:document.querySelector('.diagram-tools'),
  status:document.querySelector('.source-status'), map:drawing, initialTheme,
  applyTheme(value) { panel.dataset.theme = value; },
  appControls:[
    settingGroup('Diagram view', $('sector'), $('home'), $('junction')),
    monitor.group, labels.group,
    settingGroup('Zoom', $('zoomout'), $('zoomin')),
    settingGroup('Data source', $('live'), $('replay')), $('replaybar'),
    settingGroup('Layout', viewLink), $('areas'), $('notice'), $('branch-status')
  ],
  installHelp:document.querySelector('.mobile-install'),
  credits:'Network Rail via Signal Maps; schedules from Open Rail, Abbey reports from Railinfo, mappings from EASMData and station codes from the Office of Rail and Road.'
});
document.querySelector('.zoom[hidden]').remove();
const toolbar = document.querySelector('.diagram-tools');
toolbar.insertBefore($('map-zoom'), toolbar.lastElementChild);
document.querySelector('.modebox').remove();
new ResizeObserver(() => {
  if (diagramOnly) render(true);
  else {
    positionPopout();
    queueCardPosition();
  }
}).observe(drawing);
new ResizeObserver(positionPopout).observe(popout);
const initialView = new URLSearchParams(location.search).get('view') ?? globalThis.transportApp?.manifest?.defaultView ?? 'sector';
preset(['hemel','watford'].includes(initialView) ? initialView : 'sector');
const saved = readSetting('hemel.view');
if (!new URLSearchParams(location.search).has('view') && Number.isFinite(saved?.centre) && Number.isFinite(saved.zoom)) {
  // Before continuous zoom, only the exact Hemel and Watford presets had names.
  activeView = ['sector','hemel','watford'].includes(saved.view) ? saved.view
    : saved.centre === home && saved.zoom === 1 ? 'hemel'
    : saved.centre === junction && saved.zoom === 2 ? 'watford' : 'sector';
  centre = saved.centre;
  requestedZoom = Math.max(0, Math.min(maxZoom, saved.zoom));
}
if (initialView === 'watford') $('sample').value = '/data/watford-replay.json';
if (initialView === 'hemel') $('sample').value = '/data/hemel-replay.json';
document.addEventListener('visibilitychange', syncLiveFeed);
window.addEventListener('offline', syncLiveFeed);
window.addEventListener('online', syncLiveFeed);
window.addEventListener('pagehide', feed.stop);
window.addEventListener('pageshow', syncLiveFeed);
const hasChristmas = !globalThis.transportApp || transportApp.manifest.data?.includes('christmas-replay.json');
if (!hasChristmas) $('sample').querySelector('[value="' + christmasSample + '"]').remove();
for (const option of $('sample').options) quickSource.append(option.cloneNode(true));
if (hasChristmas && readSetting('hemel.christmas', false)) {
  $('sample').value = christmasSample;
  await switchMode('replay');
} else {
  syncLiveFeed();
  await switchMode('preview');
}
setInterval(() => {
  if (mode !== 'replay' && !document.hidden) {
    live = feed.snapshot();
    if (mode === 'preview' && ['Live','Partial'].includes(live.status)) switchMode('live');
    else render();
  } else if (mode !== 'live' && !playing && !document.hidden) updateHemelCards(replayBoard);
}, 1000);

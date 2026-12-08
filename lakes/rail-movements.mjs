import railMap from './public/data/rail.json' with { type: 'json' };
import { expireMs, nearestRailSegment, project, railOperatorName } from './public/model.mjs';

// Active trains at these stations cover the three corridors in both directions.
// The activity boards supply TRUST train IDs, including for passing trains.
const boards = ['WDM', 'KEN', 'OXN', 'LAN', 'PNR', 'CAR', 'GOS', 'ULV', 'BIF', 'MLM', 'RAV', 'SEL', 'CKL', 'WTH'];
const places = new Map();
function addPlace(key, place) {
  if (!places.has(key)) places.set(key, []);
  places.get(key).push(place);
}
for (const [route, line] of Object.entries(railMap.lines)) {
  for (const { code, name, point, vertex } of line.stations) {
    const { west, north, units, aspect } = railMap.frame;
    addPlace(code, { route, code, name, vertex, point: [west + point[0] / (units * aspect), north - point[1] / units] });
  }
}
// Network Rail TPS nodes on CGJ7, via https://vaildata.uk/bplan/tiploc .
// Railinfo uses the shorter TRUST names for SHAPSMT and EDENVGL.
for (const [names, point] of [
  [['Milnthorpe'], [-2.74771, 54.22526]], // MLNT
  [['Grayrigg'], [-2.62101, 54.35791]], // GRIGG
  [['Tebay'], [-2.59842, 54.42528]], // TEBAY
  [['Shap', 'Shap Summit'], [-2.66243, 54.49125]], // SHAPSMT
  [['Shap Harrisons Sidings'], [-2.68895, 54.54519]], // SHAPHNS
  [['Eden Valley', 'Eden Valley Goods Loop'], [-2.71336, 54.62268]], // EDENVGL
  [['Southwaite'], [-2.85859, 54.79887]], // SOTHWAT
  [['Upperby Bridge Junction'], [-2.91347, 54.87263]], // CARLUBJ
  [['Upperby Junction'], [-2.92024, 54.87976]], // CARLUJN
]) {
  const { vertex } = nearestRailSegment(project(point, railMap.frame), railMap.lines.wcml.track);
  for (const name of names) addPlace(name, { route: 'wcml', name, point, vertex });
}

// Several other railways also use these locations. Require a preceding
// report on our line before assigning a train to one of them.
const junctions = new Set(['LAN', 'CNF', 'OXN', 'CAR', 'WTH']);
const agencies = { 12: 'Lumo', 20: 'TransPennine Express', 23: 'Northern', 65: 'Avanti West Coast' };
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
const precision = 'Last reported location';

function reportedPlaces(call) {
  return places.get(call.crs) || places.get(call.location) || [];
}

export function movementFix(id, journey, now) {
  if (journey?.service?.train_id !== id || !Array.isArray(journey.calls)) return null;
  const calls = journey.calls
    .filter(c => c && ['ARRIVAL', 'DEPARTURE', 'PASS'].includes(c.event_type))
    .map(call => ({ call, time: Date.parse(call.actual_ts) }))
    .filter(row => Number.isFinite(row.time) && row.time <= now)
    .sort((a, b) => b.time - a.time);
  const latest = calls[0]?.time;
  if (!latest || now - latest >= expireMs) return null;
  const group = calls.filter(row => row.time === latest);
  if (group.some(({ call }) => call.train_terminated)) return null;
  // TRUST may report a station and a signalling alias at exactly the same time.
  const row = group.find(({ call }) => places.has(call.crs)) || group.find(({ call }) => reportedPlaces(call).length);
  if (!row) return null;
  const candidates = reportedPlaces(row.call);
  const prior = calls.find(({ call, time }) => {
    if (time === latest) return false;
    const here = reportedPlaces(call);
    if (!here.length) return Boolean(call.crs); // An intervening off-route station breaks continuity.
    return !here.some(p => candidates.some(q => q.route === p.route && q.vertex === p.vertex));
  });
  const previous = prior ? reportedPlaces(prior.call) : [];
  const matched = candidates.filter(p => previous.some(q => q.route === p.route));
  const place = matched.length === 1 ? matched[0] : candidates.length === 1 ? candidates[0] : null;
  if (!place || (junctions.has(place.code) && !matched.length)) return null;
  const from = previous.find(p => p.route === place.route);
  // Lancaster–Carnforth is also used by Morecambe/Leeds workings.
  if (place.route === 'coast' && junctions.has(place.code) && junctions.has(from?.code)) return null;
  const head = id.slice(2, 6);
  return {
    id: 'rail-' + id, route: place.route, point: place.point, time: latest,
    direction: from ? Math.sign(place.vertex - from.vertex) : null,
    label: head, agency: railOperatorName(agencies[journey.service.toc_id]) || 'Rail',
    precision, last: place.name, lastCode: place.code, lastTime: clock.format(latest),
    lastStop: Boolean(place.code && group.some(({ call }) => call.crs === place.code &&
      (call.event_type === 'ARRIVAL' || (call.event_type === 'DEPARTURE' && call.gbtt_ts)))),
  };
}

// One bounded poll per minute per feed instance. The national map is checked
// independently, so it can take over even during a fallback cooldown.
export function createMovementFeed() {
  let cached, nextPoll = 0;
  return async function movementFeed() {
    const now = Date.now();
    if (now < nextPoll && cached) return cached;
    nextPoll = now + 60_000;
    const timeout = AbortSignal.timeout(5_000);
    let limited = false, failures = 0;
    async function read(path) {
      const response = await fetch('https://api.railinfo.uk/' + path, { signal: timeout,
        headers: { 'User-Agent': 'LakesTransitMap/0.1 (rjp44/trains)' } });
      if (response.status === 429) {
        limited = true;
        const retry = response.headers.get('retry-after');
        const until = /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry);
        if (Number.isFinite(until)) nextPoll = Math.max(nextPoll, until);
      }
      if (!response.ok) throw Error('Railinfo HTTP ' + response.status);
      return response.json();
    }
    async function each(items, visit) {
      let i = 0;
      async function worker() {
        while (i < items.length && !limited && !timeout.aborted) {
          const item = items[i++];
          try { await visit(item); } catch { failures++; }
        }
      }
      await Promise.all(Array.from({ length: Math.min(6, items.length) }, worker));
    }
    const candidates = new Map();
    let boardsRead = 0;
    await each(boards, async code => {
      const board = await read('boards/' + code + '?window_hours=1');
      if (board.crs !== code || !Array.isArray(board.movements)) throw Error('Invalid activity board');
      boardsRead++;
      for (const event of board.movements) {
        const t = Date.parse(event.actual_ts);
        if (!/^[A-Z0-9]{10}$/.test(event.train_id) || !Number.isFinite(t) || t > now || now - t > 45 * 60_000) continue;
        const prev = candidates.get(event.train_id);
        if (!prev || t > prev.time || (t === prev.time && event.train_terminated))
          candidates.set(event.train_id, { time: t, finished: event.train_terminated });
      }
    });
    const ids = [...candidates].filter(([, entry]) => !entry.finished)
      .sort((a, b) => b[1].time - a[1].time).map(([id]) => id);
    const fixes = new Map();
    const resolved = new Set();
    await each(ids.slice(0, 48), async id => {
      const service = await read('services/' + id);
      if (service?.service?.train_id !== id || !Array.isArray(service.calls)) throw Error('Invalid service movements');
      const fix = movementFix(id, service, Date.now());
      resolved.add(id);
      if (fix) fixes.set(id, fix);
    });
    const partial = failures > 0 || boardsRead < boards.length || resolved.size < ids.length;
    if (partial) {
      for (const fix of cached?.vehicles || []) {
        const id = fix.id.slice(5);
        if (!resolved.has(id) && !candidates.get(id)?.finished && Date.now() - fix.time < expireMs) fixes.set(id, fix);
      }
    }
    const ok = boardsRead > 0 && (!ids.length || resolved.size > 0);
    cached = { source: 'movements', generated: now, vehicles: [...fixes.values()], ok, partial };
    if (!ok) cached.failure = limited ? { kind: 'http', status: 429 } : { kind: timeout.aborted ? 'timeout' : 'network' };
    return cached;
  };
}

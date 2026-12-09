// Distances are map units. At this map's latitude one unit is about 108 metres.
const halfWindow = 4;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function makePath(points) {
  const path = [];
  let distance = 0;
  for (const [x, y] of points) {
    const last = path.at(-1);
    if (last) {
      const step = Math.hypot(x - last.x, y - last.y);
      if (!step) continue;
      distance += step;
    }
    path.push({ x, y, distance });
  }
  return path;
}

function pointAt(path, distance) {
  let lo = 0,
    hi = path.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (path[mid].distance < distance) lo = mid;
    else hi = mid;
  }
  const a = path[lo],
    b = path[hi];
  const t = clamp((distance - a.distance) / (b.distance - a.distance), 0, 1);
  return [a.x + t * (b.x - a.x), a.y + t * (b.y - a.y)];
}

export function routeBearing(path, distance) {
  const a = pointAt(path, distance - halfWindow);
  let b = pointAt(path, distance + halfWindow);
  // On a tight turnback the two ends of the window can coincide.
  if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.1) b = pointAt(path, distance);
  return ((Math.atan2(b[0] - a[0], a[1] - b[1]) * 180) / Math.PI + 360) % 360;
}

export function nearest(path, x, y, expected) {
  let best = Infinity,
    distance = 0;
  for (let i = 1; i < path.length; ++i) {
    const a = path[i - 1],
      b = path[i],
      dx = b.x - a.x,
      dy = b.y - a.y;
    const span = b.distance - a.distance;
    const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy), 0, 1);
    const along = a.distance + t * span;
    // Only break near-ties on returning/shared stretches with scheduled journey progress.
    const error =
      Math.hypot(x - a.x - t * dx, y - a.y - t * dy) +
      (expected == null ? 0 : 0.35 * Math.abs(along / path.at(-1).distance - expected));
    if (error < best) {
      best = error;
      distance = along;
    }
  }
  return { distance, error: best };
}

export class BusPaths {
  constructor(timetable, project) {
    this.paths = (timetable?.paths || []).map((points) => makePath(points.map(project)));
    this.variants = new Map();
    const seen = new Set();
    for (const trip of timetable?.trips || []) {
      if (!this.paths[trip.path]) continue;
      const calls = timetable.patterns[trip.pattern];
      const origin = calls[0][0],
        terminus = calls.at(-1)[0];
      const key = [trip.route, trip.path, origin, terminus].join('/');
      if (seen.has(key)) continue;
      seen.add(key);
      if (!this.variants.has(trip.route)) this.variants.set(trip.route, []);
      this.variants.get(trip.route).push({ path: trip.path, origin, terminus });
    }
  }
  locate(bus, x, y, trip, expected) {
    let bestRank = -1,
      bestError = Infinity,
      result = null;
    const variants = trip && this.paths[trip.path] ? [trip] : this.variants.get(bus.route) || [];
    for (const variant of variants) {
      const path = this.paths[variant.path];
      if (path.length < 2) continue;
      const rank =
        Number(!!bus.origin && variant.origin === bus.origin) +
        Number(!!bus.terminus && variant.terminus === bus.terminus);
      if (rank < bestRank) continue;
      const { distance, error } = nearest(path, x, y, expected);
      const bearing = routeBearing(path, distance);
      // With no journey identity, use GPS only to choose between parallel directional traces.
      const penalty =
        !trip && !rank && Number.isFinite(bus.bearing)
          ? 0.6 * (1 - Math.cos(((bearing - bus.bearing) * Math.PI) / 180))
          : 0;
      if (rank > bestRank || error + penalty < bestError) {
        bestRank = rank;
        bestError = error + penalty;
        result = { path, distance, bearing, pathId: variant.path };
      }
    }
    return result;
  }
}

export function vehicleView(bearing) {
  if (!Number.isFinite(bearing) || bearing < 0 || bearing > 360) return 'front';
  // Measured from east/west, this angle repeats every half turn.
  const tilt = Math.abs((bearing % 180) - 90);
  if (tilt <= 22.5) return 'side';
  if (tilt >= 67.5) return 'roof';
  return 'oblique';
}
export { vehicleView as busView };

// Map Y increases south. For a forward vector (fx, fy), (fy, -fx) points left.
const halfLane = 12;
function slot(x, y, bearing, distance, path, unit, lane = 0) {
  const a = (Number.isFinite(bearing) && bearing >= 0 ? bearing : 90) * Math.PI / 180;
  const fx = Math.sin(a), fy = -Math.cos(a);
  x += lane * unit * fy;
  y -= lane * unit * fx;
  // The bus outline includes a chevron ahead of its centre.
  const cx = x + (path ? 2.5 * unit * fx : 0), cy = y + (path ? 2.5 * unit * fy : 0);
  const length = (path ? 19.3 : 19) * unit;
  const width = (path && vehicleView(bearing) === 'roof' ? 8.3 : 11.5) * unit;
  const w = length * Math.abs(fx) + width * Math.abs(fy);
  const h = length * Math.abs(fy) + width * Math.abs(fx);
  return {x, y, bearing, drawDistance: distance, lane, path, fx, fy, cx, cy, length, width,
    box: [cx - w, cy - h, 2 * w, 2 * h]};
}

// Test the two long and two short axes. Diagonal buses can sit alongside one another
// even when the screen-aligned rectangles around them overlap.
function penetration(a, b) {
  if (a.box[0] + a.box[2] <= b.box[0] || b.box[0] + b.box[2] <= a.box[0] ||
      a.box[1] + a.box[3] <= b.box[1] || b.box[1] + b.box[3] <= a.box[1]) return 0;
  const dx = a.cx - b.cx, dy = a.cy - b.cy;
  const c = Math.abs(a.fx * b.fx + a.fy * b.fy), s = Math.abs(a.fx * b.fy - a.fy * b.fx);
  return Math.max(0, Math.min(
    a.length + b.length * c + b.width * s - Math.abs(dx * a.fx + dy * a.fy),
    a.width + b.length * s + b.width * c - Math.abs(dx * a.fy - dy * a.fx),
    b.length + a.length * c + a.width * s - Math.abs(dx * b.fx + dy * b.fy),
    b.width + a.length * s + a.width * c - Math.abs(dx * b.fy - dy * b.fx)));
}

function placeBus(marker, occupied, unit, inside, allowLanes) {
  const {path, distance} = marker;
  const length = path.at(-1).distance;
  let best = slot(...pointAt(path, distance), routeBearing(path, distance), distance, path, unit);
  const cost = (candidate, omit) => occupied.reduce((n, other) =>
    n + (other === omit ? 0 : penetration(candidate, other)), 0);
  let score = cost(best);
  if (!score || !inside(best.x, best.y)) return best;

  function tryDistance(d, lane) {
    const [x, y] = pointAt(path, d);
    const candidate = slot(x, y, routeBearing(path, d), d, path, unit, lane);
    if (!inside(candidate.x, candidate.y)) return false;
    const error = cost(candidate);
    if (lane === halfLane && error) {
      // Split an opposing pair across the road together, checking both new positions.
      for (const other of occupied) {
        if (!other.path || other.lane || candidate.fx * other.fx + candidate.fy * other.fy > -0.92 ||
            Math.abs((other.x - x) * candidate.fy - (other.y - y) * candidate.fx) > 4 * unit ||
            !penetration(candidate, other)) continue;
        const shifted = slot(other.x, other.y, other.bearing, other.drawDistance, other.path, unit, halfLane);
        if (!inside(shifted.x, shifted.y) || penetration(shifted, candidate) ||
            cost(candidate, other) || cost(shifted, other)) continue;
        Object.assign(other, shifted);
        best = candidate;
        return true;
      }
    }
    if (error < score) { best = candidate; score = error; }
    return error === 0;
  }

  const step = 3 * unit;
  // Exhaust the centreline before using a parallel lane. Always start at the observation.
  for (const lane of allowLanes ? [0, halfLane, 2 * halfLane] : [0]) {
    if (lane === halfLane) {
      // On a bend, using the same point on the trace gives two abreast buses exactly the same heading.
      const neighbours = occupied.filter(other => other.path === path && !other.lane &&
        Math.abs(other.drawDistance - distance) <= 2 * other.length)
        .sort((a, b) => Math.abs(a.drawDistance - distance) - Math.abs(b.drawDistance - distance));
      for (const other of neighbours) {
        if (tryDistance(other.drawDistance, 2 * halfLane)) return best;
      }
    }
    if (tryDistance(distance, lane)) return best;
    for (let delta = step; delta - step < Math.max(distance, length - distance); delta += step) {
      if (delta - step < distance && tryDistance(Math.max(0, distance - delta), lane)) return best;
      if (delta - step < length - distance && tryDistance(Math.min(length, distance + delta), lane)) return best;
    }
  }
  return best;
}

// A compact overview grows smoothly into the full-size close-up.
export function vehicleScale(zoom) {
  const stops = Math.log2(zoom);
  return Math.min(2.4, 1 + 0.35 * stops) * Math.min(1, 0.8 + 0.1 * stops);
}

export function placeVehicles(markers, unit, inside) {
  // Short directed paths have fewer possible slots. Place them first after all fixed positions.
  const ordered = markers
    .slice()
    .sort(
      (a, b) =>
        Number(!!a.path) - Number(!!b.path) ||
        (a.path?.at(-1).distance ?? 0) - (b.path?.at(-1).distance ?? 0) ||
        (a.pathId ?? -1) - (b.pathId ?? -1) ||
        a.distance - b.distance ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  let slots;
  for (const size of [1, 0.92, 0.85]) {
    slots = [];
    let crowded = false;
    for (const m of ordered) {
      const placed = m.path ? placeBus(m, slots, unit * size, inside, size === 0.85)
        : slot(m.x, m.y, m.bearing, m.distance, null, unit * size);
      if (m.path && inside(placed.x, placed.y) && slots.some(other => penetration(placed, other))) crowded = true;
      m.size = size;
      slots.push(placed);
    }
    if (!crowded) break;
  }
  // The search can find a space behind an earlier bus. Assign the final positions
  // in journey order, including each position's heading and hit box.
  for (let first = 0; first < ordered.length; ) {
    let end = first + 1;
    while (end < ordered.length && ordered[end].path === ordered[first].path) ++end;
    const group = slots.slice(first, end);
    if (ordered[first].path) group.sort((a, b) => a.drawDistance - b.drawDistance);
    for (const [i, {x, y, bearing, box, drawDistance}] of group.entries()) {
      Object.assign(ordered[first + i], {x, y, bearing, box, drawDistance});
    }
    first = end;
  }
  return markers;
}

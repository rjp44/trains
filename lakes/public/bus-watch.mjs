import { nearest } from './bus-layout.mjs';

const fresh = 120_000;
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));

// Interpolate a last-stop passage between consecutive GPS reports. Keep that
// timestamp for later fixes on the same leg, including when the bus slows down.
export function legTiming(previous, bus, journey, leg, along, start, end, booked, reported) {
  let left = reported || 0;
  if (!left && previous?.journey === journey && bus.time >= previous.time && bus.time - previous.time < fresh) {
    if (previous.leg === leg) left = previous.left;
    else if (previous.along <= start && along > previous.along)
      left = previous.time + (bus.time - previous.time) * (start - previous.along) / (along - previous.along);
  }
  const fraction = clamp((along - start) / Math.max(.01, end - start), 0, 1);
  let seconds = booked;
  if (left > 0 && left <= bus.time && fraction >= .12)
    seconds = clamp((bus.time - left) / 1000 / fraction, booked * .35, booked * 4);
  return {journey, leg, along, time: bus.time, left, remaining: seconds * (1 - fraction)};
}

// Distances along a matched route handle bends. For a monitored next call without
// a route match, use the raw GPS segment and the stop pole instead.
function passedStop(target, gps, prev, pole, scale) {
  const {point, along, trip} = gps;
  const matched = target.targetAlong != null && trip === target.trip;
  const nearCall = matched ? Math.abs(along - target.targetAlong) * scale <= 65 : target.nextCall;
  if (nearCall && Math.hypot(point[0] - pole[0], point[1] - pole[1]) * scale <= 35) return true;
  if (!prev || gps.time <= prev.time || gps.time - prev.time >= fresh) return false;
  const maxTravel = (gps.time - prev.time) * .04 + 70; // 40 m/s plus GPS tolerance
  if (matched && prev.trip === trip)
    return prev.along < target.targetAlong && along >= target.targetAlong && (along - prev.along) * scale <= maxTravel;
  if (!target.nextCall) return false;
  const dx = point[0] - prev.point[0], dy = point[1] - prev.point[1];
  const length = Math.hypot(dx, dy);
  if (!length || length * scale > maxTravel) return false;
  const t = ((pole[0] - prev.point[0]) * dx + (pole[1] - prev.point[1]) * dy) / (length * length);
  return t > 0 && t <= 1 && Math.hypot(prev.point[0] + t*dx - pole[0], prev.point[1] + t*dy - pole[1]) * scale <= 35;
}

export class BusWatch {
  constructor(timetable, paths, project, metresPerUnit) {
    Object.assign(this, {timetable, paths, project, metresPerUnit});
    this.distances = new Map();
    this.history = new Map();
    this.alerts = new Map();
  }
  predict(v, group, now, gps = {}) {
    const tt = this.timetable;
    const calls = v.calls?.filter(c => tt.stops[c.ref]?.group === group && (c.atStop || c.eta >= now - 30_000)) || [];
    const source = calls.find(c => c.atStop) || calls.reduce((best, c) => !best || c.eta < best.eta ? c : best, null);
    const trip = tt.match(v);
    const journey = [v.id, v.route, v.departure || v.serviceDate || new Date(v.time).toISOString().slice(0, 10)].join('/');
    let eta = source && (source.atStop ? v.time : source.eta), approach = !!source?.atStop;
    Object.assign(gps, {journey, time: v.time, point: this.project(v.point)});
    let nextCall = !!source?.next, targetAlong;
    const startTime = Date.parse(v.departure);
    let ref = source?.ref, visit = '';
    // A monitored next call can supply the destination and position evidence even
    // when the local timetable has no matching trip.
    if (source?.next && Number.isFinite(v.bearing)) {
      const [x,y] = gps.point, [sx,sy] = this.project(tt.stops[source.ref].point);
      const distance = Math.hypot(sx-x,sy-y) * this.metresPerUnit;
      const heading = Math.atan2(sx-x,y-sy) - v.bearing * Math.PI/180;
      if (distance <= 35 || (distance <= 400 && source.eta - v.time <= 120000 && Math.cos(heading) >= .5)) approach = true;
    }
    const path = trip && this.paths.paths[trip.path];
    if (path?.length >= 2) {
      const pattern = tt.patterns[trip.pattern], duration = pattern.at(-1)[1];
      const fix = nearest(path, ...gps.point, duration > 0 ? clamp((v.time - Date.parse(v.departure)) / (1000 * duration), 0, 1) : null);
      const key = trip.path + '/' + trip.pattern;
      if (!this.distances.has(key)) {
        let last = 0;
        this.distances.set(key, pattern.map(([stop, at]) =>
          last = Math.max(last, nearest(path, ...this.project(tt.stops[stop].point), duration ? at / duration : null).distance)));
      }
      const distances = this.distances.get(key);
      // Include a small GPS tolerance at the pole. Index zero is the journey origin.
      const next = distances.findIndex((d, i) => i > 0 && d >= fix.distance - .12);
      if (fix.error * this.metresPerUnit <= 50) Object.assign(gps, {trip, along: fix.distance});
      if (next > 0 && fix.error * this.metresPerUnit <= 180) {
        const last = next - 1;
        const target = pattern.findIndex(([stop, , , pickup, , dropoff], i) =>
          i >= next && (pickup || dropoff) && tt.stops[stop].group === group && (!source || source.ref === stop));
        const booked = Math.max(10, pattern[next][1] - pattern[last][2]);
        const reported = v.lastDeparture?.ref === pattern[last][0] ? v.lastDeparture.time : 0;
        const timing = legTiming(this.history.get(v.id), v, journey, next, fix.distance,
          distances[last], distances[next], booked, reported);
        this.history.set(v.id, timing);
        if (target >= 0) {
          ref = pattern[target][0];
          targetAlong = distances[target];
          nextCall ||= target === next;
          if (pattern.some(([s], i) => i !== target && s === ref)) visit = String(target);
          eta ??= Math.max(v.time, startTime) + 1000 * (timing.remaining + pattern[target][1] - pattern[next][1]);
          approach ||= v.time >= startTime && target === next && (distances[target] - fix.distance) * this.metresPerUnit <= 400;
        }
      }
    }
    if (!eta || eta < now - fresh) return null;
    return {journey: journey + '/' + ref + '/' + visit, eta, approach, route: v.route,
      group, ref, trip, targetAlong, nextCall, atStop: !!source?.atStop, started: !(v.time < startTime),
      destination: v.destination || trip?.destination || v.label, source: !!source};
  }
  arrivals(vehicles, group, now, lead, ring) {
    const arrivals = [];
    for (const [key, state] of this.alerts) if (state.until < now) this.alerts.delete(key);
    for (const [key, state] of this.history) if (now - state.time >= fresh) this.history.delete(key);
    for (const v of vehicles) {
      if (now - v.time >= fresh || v.time > now + 5000) continue;
      const gps = {};
      const bus = this.predict(v, group, now, gps);
      if (bus) arrivals.push(bus);
      if (!ring) continue;
      if (bus) {
        const state = this.alerts.get(bus.journey) || {firstSeen: gps.time};
        if (state.gps && gps.time < state.gps.time) continue;
        Object.assign(state, {bus, seen: gps.time, until: Math.max(bus.eta, now) + 600_000});
        this.alerts.set(bus.journey, state);
      }
      // The source may have removed the call between the two fixes that bracket the stop.
      for (const state of this.alerts.values()) {
        const target = state.bus, prev = state.gps;
        if (target.group !== group || state.arrived) continue;
        if (target !== bus && (!prev || prev.journey !== gps.journey || gps.time - state.seen >= fresh)) continue;
        if (prev && gps.time < prev.time) continue;
        const pole = this.project(this.timetable.stops[target.ref].point);
        const departed = v.lastDeparture;
        const reported = (target === bus && bus.atStop) || (prev && departed?.ref === target.ref &&
          departed.time > state.firstSeen && departed.time <= gps.time && gps.time - departed.time < fresh);
        if (reported || (target.started && passedStop(target, gps, prev, pole, this.metresPerUnit))) {
          ring(true);
          state.arrived = true;
        } else if (target === bus && !state.early && lead > 0 &&
                   bus.eta >= now && bus.eta - now <= lead * 60_000) {
          ring(false);
          state.early = true;
        }
        state.gps = gps;
      }
    }
    return arrivals.sort((a, b) => a.eta - b.eta);
  }
}

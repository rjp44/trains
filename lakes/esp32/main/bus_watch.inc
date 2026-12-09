// The packed routes run in trip order. Cache distances along the road, including
// the return leg of routes that visit the same stop more than once.
std::map<std::pair<int,int>, std::vector<float>> callDistances;
const std::vector<float> &stopDistances(const Trip &trip) {
    auto &out = callDistances[{trip.path,trip.pattern}];
    if (!out.empty()) return out;
    const auto p = patterns[trip.pattern];
    const float duration = calls[p.offset+p.count-1].arrival;
    out.reserve(p.count);
    float last = 0;
    for (unsigned i = 0; i < p.count; ++i) {
        const auto &c = calls[p.offset+i];
        const auto point = stops[c.stop].point;
        auto match = bus::nearest(busPaths[trip.path], {point.x/8.f, point.y/8.f},
                                  duration > 0 ? c.arrival/duration : -1);
        out.push_back(last = std::max(last, match.distance));
    }
    return out;
}
void trackBus(Vehicle &v, const Trip &trip, const Snapshot *previous) {
    v.matchedTrip = int(&trip - trips.data());
    const auto &dist = stopDistances(trip);
    if (dist.size() < 2) return;
    auto it = std::lower_bound(dist.begin()+1, dist.end(), v.along-.12f);
    if (it == dist.end()) return;
    const int next = v.nextCall = int(it - dist.begin());
    const auto *pattern = calls.data() + patterns[trip.pattern].offset;
    const auto last = pattern[next-1];
    const float start = dist[next-1], fraction = std::clamp((v.along-start)/std::max(.01f,*it-start),0.f,1.f);
    if (v.departedRef == stops[last.stop].ref) v.leftLastStop = v.departedTime;
    if (!v.leftLastStop && previous) {
        for (const auto &old : previous->vehicles) {
            if (old.id != v.id || old.matchedTrip != v.matchedTrip || old.departure != v.departure ||
                old.nextCall < 0 || old.time > v.time || v.time-old.time >= 120000) continue;
            if (old.nextCall == next) v.leftLastStop = old.leftLastStop;
            else if (old.along <= start && v.along > old.along)
                v.leftLastStop = bus::passageTime(old.time, v.time, (start-old.along)/(v.along-old.along));
            break;
        }
    }
    float booked = std::max(10, pattern[next].arrival-last.departure);
    float seconds = booked;
    if (v.leftLastStop > 0 && v.leftLastStop <= v.time && fraction >= .12f)
        seconds = std::clamp((v.time-v.leftLastStop)/1000.f/fraction, booked*.35f, booked*4);
    v.remainingSeconds = seconds*(1-fraction);
}
struct BusArrival {
    std::string key, destination;
    int stop = -1, trip = -1;
    float targetAlong = -1;
    bool next = false, atStop = false, started = true;
    int64_t eta = 0;
    bool approach = false, source = false;
};
std::string busJourney(const Vehicle &v) {
    return v.id + "/" + std::to_string(v.route) + "/" + (!v.departure.empty() ? v.departure :
        !v.serviceDate.empty() ? v.serviceDate : std::to_string(london(v.time).day));
}
BusArrival arrivalAt(const Vehicle &v, int group, int64_t now) {
    BusArrival result;
    std::string ref;
    int visit = -1;
    for (const auto &call : v.busCalls) {
        auto stop = std::find_if(stops.begin(), stops.end(), [&](const Stop &s) { return call.ref == s.ref; });
        if (stop == stops.end() || int(stop->group) != group || (!call.atStop && call.eta < now-30000)) continue;
        if (result.atStop || (result.eta && !call.atStop && result.eta <= call.eta)) continue;
        result.stop = int(stop - stops.begin());
        result.next = call.next;
        result.source = true; result.atStop = result.approach = call.atStop;
        result.eta = call.atStop ? v.time : call.eta;
        ref = call.ref;
        if (call.next && v.bearing >= 0) {
            const auto p = stop->point;
            const double dx = p.x/8.-v.x, dy = p.y/8.-v.y, metres = std::hypot(dx,dy)*111200/units;
            const auto angle = std::atan2(dx,-dy) - v.bearing*bus::radians;
            if (metres <= 35 || (metres <= 400 && call.eta-v.time <= 120000 && std::cos(angle) >= .5))
                result.approach = true;
        }
    }
    const Trip *trip = v.matchedTrip >= 0 ? &trips[v.matchedTrip] : nullptr;
    if (trip && v.nextCall >= 0) {
        const auto &p = patterns[trip->pattern];
        const auto *pattern = calls.data() + p.offset;
        for (unsigned i = v.nextCall; i < p.count; ++i) {
            const auto &c = pattern[i];
            const auto &s = stops[c.stop];
            if (int(s.group) != group || (!c.pickup && !c.dropoff) || (!ref.empty() && ref != s.ref)) continue;
            ref = s.ref;
            result.stop = c.stop;
            result.trip = v.matchedTrip;
            result.targetAlong = stopDistances(*trip)[i];
            result.next |= int(i) == v.nextCall;
            for (unsigned j = 0; j < p.count; ++j)
                if (i != j && pattern[j].stop == c.stop) { visit = i; break; }
            const auto dep = departure(v.departure), fix = london(v.time);
            const int beforeDeparture = std::max(0, (dep.day-fix.day)*86400 + dep.second-fix.second);
            if (!result.source) result.eta = v.time + int64_t(1000 * (beforeDeparture + v.remainingSeconds+c.arrival-pattern[v.nextCall].arrival));
            result.started = fix.day > dep.day || (fix.day == dep.day && fix.second >= dep.second);
            if (result.started &&
                int(i) == v.nextCall && (stopDistances(*trip)[i]-v.along)*111200/units <= 400)
                result.approach = true;
            break;
        }
    }
    if (!result.eta || result.eta < now-120000) return {};
    result.destination = std::string(routes[v.route].name) + "  To " +
        (!v.destination.empty() ? v.destination : trip ? trip->dest : v.label);
    result.key = busJourney(v) + "/" + ref + "/" + std::to_string(visit);
    return result;
}
struct ScheduledBus { std::string title, time; int64_t eta = 0; };
ScheduledBus scheduledBus(int group, int64_t now) {
    const Clock clock = london(now);
    std::map<const Trip*,int> tracked;
    if (active().busOk && (replaying() || !liveFailed))
        for (const auto &v : active().vehicles)
            if (v.matchedTrip >= 0 && now-v.time < 120000 && v.time <= now+5000)
                tracked[&trips[v.matchedTrip]] = v.serviceDate.empty() ? departure(v.departure).day : dayNumber(v.serviceDate);
    int best = clock.second + 7*86400;
    ScheduledBus result;
    for (const auto &t : trips) {
        const auto p = patterns[t.pattern];
        for (unsigned i = 0; i < p.count; ++i) {
            const auto &c = calls[p.offset+i];
            if ((!c.pickup && !c.dropoff) || int(stops[c.stop].group) != group) continue;
            for (int d = -1; d <= 7; ++d) {
                int at = d*86400 + t.start + c.arrival;
                if (at < clock.second || at >= best || !runs(t,clock.day+d)) continue;
                auto observed = tracked.find(&t);
                if (observed != tracked.end() && observed->second == clock.day+d) continue;
                best = at;
                result.eta = now + int64_t(at - clock.second)*1000;
                result.title = std::string(routes[t.route].name) + "  To " + t.dest;
                result.time = "Scheduled " + (at>=86400 ? "+" + std::to_string(at/86400) + "d " : "") + hhmm(at);
            }
        }
    }
    return result;
}
struct BusFix {
    int64_t time = 0;
    double x = 0, y = 0;
    float along = 0;
    int trip = -1;
};
struct BusAlertState {
    std::string journey;
    BusArrival target;
    BusFix previous;
    int64_t firstSeen = 0, seen = 0, until = 0;
    bool early = false, arrived = false;
};
std::map<std::string, BusAlertState> busAlerts;
void resetBusAlerts() { busAlerts.clear(); }

bool passedStop(const BusArrival &target, const BusFix &gps, const BusFix &prev) {
    const auto p = stops[target.stop].point;
    const double x = p.x / 8., y = p.y / 8., scale = 111200 / units;
    const bool matched = target.trip >= 0 && gps.trip == target.trip;
    const bool nearCall = matched ? std::abs(gps.along - target.targetAlong) * scale <= 65 : target.next;
    if (nearCall && std::hypot(gps.x - x, gps.y - y) * scale <= 35) return true;
    const auto elapsed = gps.time - prev.time;
    if (!prev.time || elapsed <= 0 || elapsed >= 120000) return false;
    const double maxTravel = elapsed * .04 + 70; // 40 m/s plus GPS tolerance
    if (matched && prev.trip == gps.trip)
        return prev.along < target.targetAlong && gps.along >= target.targetAlong &&
               (gps.along - prev.along) * scale <= maxTravel;
    if (!target.next) return false;
    const double dx = gps.x - prev.x, dy = gps.y - prev.y, length = std::hypot(dx, dy);
    if (!length || length * scale > maxTravel) return false;
    const double t = ((x-prev.x)*dx + (y-prev.y)*dy) / (length*length);
    return t > 0 && t <= 1 && std::hypot(prev.x+t*dx-x, prev.y+t*dy-y) * scale <= 35;
}
void checkBusAlerts(const Vehicle &v, const BusArrival &bus, int64_t now) {
    const auto journey = busJourney(v);
    const BusFix gps{v.time,v.x,v.y,v.along,v.gpsOnPath ? v.matchedTrip : -1};
    if (bus.eta) {
        auto &state = busAlerts[bus.key];
        if (gps.time < state.previous.time) return;
        if (!state.firstSeen) state.firstSeen = gps.time;
        state.journey = journey;
        state.target = bus;
        state.seen = gps.time;
        state.until = std::max(bus.eta, now) + 600000;
    }
    for (auto &[key, state] : busAlerts) {
        const auto &target = state.target;
        const auto &prev = state.previous;
        if (state.journey != journey || gps.time < prev.time || gps.time-state.seen >= 120000 || state.arrived) continue;
        const bool current = key == bus.key;
        const bool reported = (current && bus.atStop) || (prev.time && v.departedRef == stops[target.stop].ref &&
            v.departedTime > state.firstSeen && v.departedTime <= gps.time && gps.time-v.departedTime < 120000);
        if (reported || (target.started && passedStop(target, gps, prev))) {
            panel::busAlert();
            state.arrived = true;
        } else if (current && !state.early && busLead && bus.eta >= now && bus.eta-now <= busLead*60000) {
            panel::busAlert();
            state.early = true;
        }
        state.previous = gps;
    }
}
BusArrival nextWatchedBus(int64_t now, bool audible) {
    BusArrival first;
    for (auto it = busAlerts.begin(); it != busAlerts.end();)
        if (it->second.until < now) it = busAlerts.erase(it); else ++it;
    if (!active().busOk || (!replaying() && liveFailed)) return first;
    for (const auto &v : active().vehicles) {
        if (v.route >= 8 || now-v.time >= 120000 || v.time > now+5000) continue;
        auto bus = arrivalAt(v, watchedGroup, now);
        if (audible) checkBusAlerts(v, bus, now);
        if (!bus.eta) continue;
        if (!first.eta || first.eta > bus.eta) first = std::move(bus);
    }
    return first;
}
void busWatchCard(uint32_t tick) {
    const int64_t now = clockMs(tick);
    auto bus = nextWatchedBus(now, false);
    static int lastGroup = -1;
    static int64_t minute = -1;
    static ScheduledBus schedule;
    static int64_t snapshotTime = -1;
    static bool previousFailure = false;
    if (minute != now/60000 || lastGroup != watchedGroup || snapshotTime != active().time || previousFailure != liveFailed) {
        schedule = scheduledBus(watchedGroup, now);
        snapshotTime = active().time; previousFailure = liveFailed;
        minute = now/60000; lastGroup = watchedGroup;
    }
    if (schedule.eta && schedule.eta < bus.eta && !bus.approach) bus = {};
    const int w=std::min(W-32,540), h=100, x=(W-w)/2, y=bottom-h-10;
    const Rect action{x+w-96,y+3,92,44};
    rect(x,y,w,h,edge); rect(x+1,y+1,w-2,h-2,paper);
    text(x+10,y+12,"Watching "+std::string(groups[watchedGroup].name),muted,w-114);
    rect(action.x,action.y,action.w,action.h,edge);
    rect(action.x+1,action.y+1,action.w-2,action.h-2,paper);
    text(action.x+10,action.y+10,"Unwatch",ink);
    text(x+10,y+48,bus.eta ? bus.destination : schedule.title.empty() ? "Waiting for a bus" : schedule.title,ink,w-20);
    std::string time = bus.eta ? std::string(bus.approach ? "Approaching  " : "") +
        (bus.source ? "Expected " : "Estimated ") + hhmm(london(bus.eta).second) : schedule.time;
    text(x+10,y+73,(replaying() ? "Replay  " : "")+time,muted,w-20);
    if (promptPlace < 0) hits.push_back({action,WatchBus,-1});
}

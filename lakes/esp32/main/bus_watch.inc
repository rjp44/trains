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
        const auto point = groups[stops[c.stop].group].point;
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
    int64_t eta = 0;
    bool approach = false, source = false;
};
BusArrival arrivalAt(const Vehicle &v, int group, int64_t now) {
    BusArrival result;
    std::string ref;
    int visit = -1;
    for (const auto &call : v.busCalls) {
        auto stop = std::find_if(stops.begin(), stops.end(), [&](const Stop &s) { return call.ref == s.ref; });
        if (stop == stops.end() || int(stop->group) != group || (!call.atStop && call.eta < now-30000)) continue;
        if (result.eta && !call.atStop && result.eta <= call.eta) continue;
        result.source = true; result.approach = call.atStop;
        result.eta = call.atStop ? v.time : call.eta;
        ref = call.ref;
        if (call.next && v.bearing >= 0) {
            const auto p = groups[stop->group].point;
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
            for (unsigned j = 0; j < p.count; ++j)
                if (i != j && pattern[j].stop == c.stop) { visit = i; break; }
            const auto dep = departure(v.departure), fix = london(v.time);
            const int beforeDeparture = std::max(0, (dep.day-fix.day)*86400 + dep.second-fix.second);
            if (!result.source) result.eta = v.time + int64_t(1000 * (beforeDeparture + v.remainingSeconds+c.arrival-pattern[v.nextCall].arrival));
            if ((fix.day > dep.day || (fix.day == dep.day && fix.second >= dep.second)) &&
                int(i) == v.nextCall && (stopDistances(*trip)[i]-v.along)*111200/units <= 400)
                result.approach = true;
            break;
        }
    }
    if (!result.eta || result.eta < now-120000) return {};
    result.destination = std::string(routes[v.route].name) + "  To " +
        (!v.destination.empty() ? v.destination : trip ? trip->dest : v.label);
    result.key = v.id + "/" + std::to_string(v.route) + "/" +
        (v.departure.empty() ? std::to_string(london(v.time).day) : v.departure) + "/" + ref + "/" + std::to_string(visit);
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
BusArrival nextWatchedBus(int64_t now, bool audible) {
    BusArrival first;
    for (auto it = busAlerts.begin(); it != busAlerts.end();)
        if (it->second.until < now) it = busAlerts.erase(it); else ++it;
    if (!active().busOk || (!replaying() && liveFailed)) return first;
    for (const auto &v : active().vehicles) {
        if (v.route >= 8 || now-v.time >= 120000 || v.time > now+5000) continue;
        auto bus = arrivalAt(v, watchedGroup, now);
        if (!bus.eta) continue;
        if (audible) {
            auto &state = busAlerts[bus.key];
            if (bus.approach && !state.approach) {
                panel::busAlert();
                state.early = state.approach = true;
            } else if (!state.early && busLead && bus.eta >= now && bus.eta-now <= busLead*60000) {
                panel::busAlert(); state.early = true;
            }
            state.until = std::max(now, bus.eta) + 600000;
        }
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

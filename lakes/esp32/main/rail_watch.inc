std::vector<int> stationPlaces;
int watchedPlace=-1, promptPlace=-1;
uint8_t busLead = 0;
struct BusAlertState { int64_t until = 0; bool early = false, approach = false; };
std::map<std::string, BusAlertState> busAlerts;
void busWatchCard(uint32_t now);
std::string followedId, followTitle, followRunning;
void returnToStation() {
    followedId.clear();
    if(watchedPlace>=0 || watchedGroup>=0) {
        auto point=watchedGroup>=0 ? groups[watchedGroup].point : places[watchedPlace].point; cx=point.x/8.f;cy=point.y/8.f;
    }
    dirty=true;
}
void selectStation(int i) {
    watchedPlace=i; watchedGroup=-1; promptPlace=-1; busAlerts.clear();
    char code[8]={};
    if(i>=0) std::snprintf(code,sizeof(code),"%s",places[i].code);
    transport::saveView("lakes_watch",code);
    returnToStation();
}
void selectBus(int group) {
    if (group < 0) { selectStation(-1); return; }
    const auto stop = std::find_if(stops.begin(), stops.end(), [&](const Stop &s) { return int(s.group) == group; });
    if (stop == stops.end()) return;
    char ref[32]{};
    std::snprintf(ref, sizeof(ref), "%s", stop->ref);
    transport::saveView("lakes_watch", ref);
    watchedPlace = -1; watchedGroup = group; promptPlace = -1;
    busAlerts.clear();
    returnToStation();
}
void loadStation() {
    char code[8]="WDM", ref[32]{};
    watchedGroup = -1;
    if (transport::loadView("lakes_watch",ref)) {
        code[0] = 0;
        ref[sizeof(ref)-1] = 0;
        for (const auto &s : stops) if (!strcmp(s.ref, ref)) { watchedGroup = s.group; break; }
    } else transport::loadView("lakes_watch",code);
    stationRoutes.assign(places.size(), 0);
    stationPlaces.clear();watchedPlace=-1;
    for(size_t i=0;i<places.size();++i) {
        const auto &p=places[i];
        if (p.route < 8) continue;
        auto first = std::find_if(stationPlaces.begin(), stationPlaces.end(),
                                  [&](int n) { return !strcmp(p.code, places[n].code); });
        if (first != stationPlaces.end()) {
            stationRoutes[*first] |= 1u << p.route;
            continue;
        }
        stationRoutes[i] = 1u << p.route;
        stationPlaces.push_back(i);
        if(!strcmp(code,p.code)) watchedPlace=i;
    }
}
const Vehicle *watchTrain(uint32_t now) {
    const auto &data=active(); std::vector<const Vehicle*> near;
    for(const auto &v:data.vehicles) {
        auto age=clockMs(now)-v.time;
        if(v.route<8 || age>=600000 || age< -60000) continue;
        if(!followedId.empty()) {
            if(v.id!=followedId) continue;
            cx=v.x;cy=v.y;return &v;
        }
        if(watchedPlace<0 || age>=120000 || (!replaying() && (liveFailed || !data.railOk))) continue;
        auto code=places[watchedPlace].code;
        if(v.lastCode==code || v.nextCode==code) near.push_back(&v);
    }
    if(!followedId.empty() && data.railOk && (replaying() || !liveFailed)) {
        returnToStation();return watchTrain(now);
    }
    return near.empty()?nullptr:near[(now/5000)%near.size()];
}
void watchCard(const Vehicle *v,uint32_t now) {
    const bool following=!followedId.empty();
    if (watchedGroup >= 0 && !following) busWatchCard(now);
    if(v || following) {
        const int w=std::min(W-32,540), h=100, x=(W-w)/2, y=bottom-h-10;
        const std::string caption = following ? "Stop following" : "Unwatch " + std::string(places[watchedPlace].name);
        const int buttonWidth = std::min(w-120, textWidth(caption)+24);
        const Rect action{x+w-buttonWidth-4,y+3,buttonWidth,44};
        rect(x,y,w,h,edge);rect(x+1,y+1,w-2,h-2,paper);
        text(x+10,y+12,following?"Following":"Station watch",muted,action.x-x-18);
        rect(action.x,action.y,action.w,action.h,edge);
        rect(action.x+1,action.y+1,action.w-2,action.h-2,paper);
        text(action.x+12,action.y+10,caption,ink,action.w-24);
        if(v) {
            followTitle=v->destination.empty()?v->label:"To "+v->destination;
            followRunning=v->next.empty()?v->last:"Next "+v->next+"  "+v->nextTime;
        }
        text(x+10,y+48,followTitle,ink,w-20);
        text(x+10,y+73,!v || (!replaying() && liveFailed) || clockMs(now)-v->time>=120000?"Last known position":followRunning,muted,w-20);
        if (promptPlace < 0) {
            if (!following && v) hits.push_back({{x,y,w,h},Marker,int(v-active().vehicles.data())});
            // Hit testing visits the last entry first, so the action wins over the train details.
            hits.push_back({action,following ? StopFollowing : WatchStation,-1});
        }
    }
    if(promptPlace>=0) {
        const int w=std::min(W-24,520), x=(W-w)/2,y=(H-94)/2;
        rect(x,y,w,94,edge);rect(x+1,y+1,w-2,92,paper);
        text(x+12,y+8,places[promptPlace].name,ink,w-24);
        const bool watched = watchedPlace == promptPlace;
        text(x+12,y+53,watched ? "Unwatch "+std::string(places[promptPlace].name) : "Watch",ink,w-110);
        text(x+w-84,y+53,"Close",muted);
        hits.push_back({{x,y+42,w-96,50},WatchStation,watched ? -1 : promptPlace});
        hits.push_back({{x+w-96,y+42,96,50},Close,-1});
    }
}

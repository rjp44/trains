#include "cJSON.h"
#include "feed-http.h"
#include "netlog.h"
#include <cstring>
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "map.h"
#include "preferences.h"
#include "rail_events.h"
#include "package.h"
#include "wifi.h"
#include <cmath>
#include <cctype>
#include <ctime>
#include <memory>

namespace {
QueueHandle_t updates;
const cJSON *field(const cJSON *o, const char *k) { return cJSON_GetObjectItemCaseSensitive(o, k); }
const char *str(const cJSON *o, const char *k) {
    const auto *v = field(o, k);
    return cJSON_IsString(v) ? v->valuestring : "";
}
double num(const cJSON *v, double fallback = -1) {
    return cJSON_IsNumber(v) && std::isfinite(v->valuedouble) ? v->valuedouble : fallback;
}
// Older deployed Lakes responses omit lastStop. Only consult the upstream map
// for a new report in stops-only mode, and require the very same train and report.
void fillMissingStops(const lakes::Snapshot &previous, lakes::Snapshot &current) {
    if (panel::sound() != panel::Sound::Stops) return;
    std::vector<lakes::Vehicle *> missing;
    const int64_t now = int64_t(time(nullptr)) * 1000;
    for (auto &v : current.vehicles)
        if (v.lastStop < 0 && lakes::newRailReport(previous, current, v, now)) missing.push_back(&v);
    if (missing.empty()) return;
    std::string raw;
    if (!transport::feedGet("rail-stop-lookup", "https://api.railinfo.uk/map/trains", raw, 2 * 1024 * 1024, 12000)) return;
    auto name = raw.find("\"trains\"");
    if (name == raw.npos) return;
    auto array = raw.find('[', name + 8);
    if (array == raw.npos) return;
    const char *pos = raw.data() + array + 1, *end = raw.data() + raw.size();
    // Parse one vehicle at a time to keep the nationwide DOM out of RAM.
    while (pos < end && !missing.empty()) {
        while (pos < end && (*pos == ',' || std::isspace(static_cast<unsigned char>(*pos)))) ++pos;
        if (pos == end || *pos != '{') break;
        const char *next = nullptr;
        std::unique_ptr<cJSON, decltype(&cJSON_Delete)> item(
            cJSON_ParseWithLengthOpts(pos, end-pos, &next, false), cJSON_Delete);
        if (!item || !next || next <= pos) break;
        pos = next;
        auto last = field(item.get(), "last");
        auto stop = field(last, "stop");
        if (!cJSON_IsBool(stop)) continue;
        auto found = std::find_if(missing.begin(), missing.end(), [&](auto *v) {
            return v->id.size() > 5 && v->id.compare(5, std::string::npos, str(item.get(),"id")) == 0 &&
                   v->lastCode == str(last,"crs") && v->last == str(last,"name") &&
                   v->lastTime == str(last,"time");
        });
        if (found != missing.end()) { (*found)->lastStop = cJSON_IsTrue(stop); missing.erase(found); }
    }
}
void worker(void *) {
    lakes::Snapshot previous;
    int previousWait = -1;
    ESP_LOGI("lakes", "C6 Wi-Fi associated; waiting for network time");
    for (;;) {
        const int wait = !(wifi_link_state() & 1) ? 1 : time(nullptr) < 1700000000 ? 2 : 0;
        if (wait != previousWait) {
            netlog::record("lakes %s", wait == 1 ? "waiting_for_wifi" : wait == 2 ? "waiting_for_UTC" : "polling");
            previousWait = wait;
        }
        if (wait) {
            vTaskDelay(pdMS_TO_TICKS(1000));
            continue;
        }
        std::string body;
        lakes::Snapshot snapshot;
        snapshot.link = wifi_link_state();
        const auto generation = snapshot.link;
        bool ok = transport::feedGet("lakes-snapshot", transport::vehicleFeed.c_str(), body, 131072, 12000);
        if (ok && !lakes::decode(body.c_str(), snapshot, true)) {
            netlog::record("lakes invalid_snapshot bytes=%u", unsigned(body.size()));
            ok = false;
        }
        snapshot.link = generation;
        if (ok) fillMissingStops(previous, snapshot);
        if (generation != wifi_link_state()) {
            netlog::record("lakes link_changed during_poll");
            ok = false;
        }
        previous.vehicles.clear();
        previous.link = generation;
        previous.railOk = ok && snapshot.railOk;
        if (previous.railOk)
            for (const auto &v : snapshot.vehicles) if (v.route >= 8) previous.vehicles.push_back(v);
        unsigned bus = 0, rail = 0;
        for (auto &v : snapshot.vehicles)
            (v.route >= 8 ? rail : bus)++;
        if (ok)
            ESP_LOGI("lakes", "HTTPS snapshot bus=%u rail=%u, sources %d/%d, timestamp=%lld", bus, rail,
                     snapshot.busOk, snapshot.railOk, (long long)snapshot.time);
        else
            ESP_LOGW("lakes", "Live fetch failed; retrying");
        auto *message = ok ? new lakes::Snapshot(std::move(snapshot)) : nullptr;
        if (xQueueSend(updates, &message, 0) != pdTRUE) {
            netlog::record("lakes local_queue_full");
            delete message;
        }
        vTaskDelay(pdMS_TO_TICKS(ok ? 30000 : 12000));
    }
}
} // namespace
void public_feed_start() {
    if (xTaskCreate(worker, "lakes_https", 12288, nullptr, 4, nullptr) != pdPASS)
        netlog::record("lakes worker_alloc_failed");
}
namespace lakes {
void initFeedQueue() {
    updates = xQueueCreate(2, sizeof(Snapshot *));
    ESP_ERROR_CHECK(updates ? ESP_OK : ESP_ERR_NO_MEM);
}
void consumeFeed(uint32_t now) {
    Snapshot *message;
    while (xQueueReceive(updates, &message, 0) == pdTRUE) {
        if (message) {
            receive(std::move(*message), now);
            delete message;
        } else
            failed();
    }
    pollBusWatch(now);
}
bool decode(const char *body, Snapshot &out, bool trace) {
    std::unique_ptr<cJSON, decltype(&cJSON_Delete)> doc(cJSON_Parse(body), &cJSON_Delete);
    if (!doc)
        return false;
    Snapshot result;
    result.time = num(field(doc.get(), "time"));
    if (result.time <= 0)
        return false;
    for (const char *key : {"bus", "rail"}) {
        auto feed = field(doc.get(), key), rows = field(feed, "vehicles");
        if (!cJSON_IsArray(rows) || !cJSON_IsBool(field(feed, "ok")))
            return false;
        bool rail = key[0] == 'r';
        (rail ? result.railOk : result.busOk) = cJSON_IsTrue(field(feed, "ok"));
        const size_t start = result.vehicles.size();
        unsigned stale = 0;
        const cJSON *row;
        cJSON_ArrayForEach(row, rows) {
            Vehicle v;
            v.route = routeIndex(str(row, "route"));
            v.id = str(row, "id");
            v.time = num(field(row, "time"));
            auto p = field(row, "point");
            double lon = num(cJSON_GetArrayItem(p, 0), 999), lat = num(cJSON_GetArrayItem(p, 1), 999);
            if (v.route < 0 || (v.route >= 8) != rail || v.id.empty() || v.time <= 0 || lon < -4 ||
                lon > -2 || lat < 53.9 || lat > 55)
                continue;
            project(lon, lat, v.x, v.y);
            v.label = str(row, "label");
            v.agency = str(row, "agency");
            v.destination = str(row, "destination");
            v.origin = str(row, "origin");
            v.terminus = str(row, "terminus");
            v.departure = str(row, "departure");
            v.serviceDate = str(row, "serviceDate");
            const cJSON *call;
            cJSON_ArrayForEach(call, field(row, "calls"))
                v.busCalls.push_back({str(call, "ref"), int64_t(num(field(call, "eta"), 0)), bool(cJSON_IsTrue(field(call, "atStop"))), bool(cJSON_IsTrue(field(call, "next")))});
            const auto *departed = field(row, "lastDeparture");
            v.departedRef = str(departed, "ref");
            v.departedTime = int64_t(num(field(departed, "time"), 0));
            v.bearing = num(field(row, "bearing"));
            v.direction = num(field(row, "direction"), 0);
            v.last = str(row, "last");
            v.next = str(row, "next");
            v.lastCode = str(row, "lastCode");
            v.nextCode = str(row, "nextCode");
            v.lastTime = str(row, "lastTime");
            auto stop = field(row, "lastStop");
            if (cJSON_IsBool(stop)) v.lastStop = cJSON_IsTrue(stop);
            v.nextTime = str(row, "nextTime");
            if (result.time - v.time >= 120000) ++stale;
            result.vehicles.push_back(std::move(v));
        }
        if (trace) {
            const auto failure = field(feed, "failure");
            const char *kind = "unknown";
            for (auto candidate : {"http", "network", "timeout", "decode"})
                if (!strcmp(candidate, str(failure, "kind"))) kind = candidate;
            const auto age = [&](const char *key) -> long long {
                const double t = num(field(feed, key));
                return t > 0 ? (result.time - int64_t(t))/1000 : -1;
            };
            const bool ok = rail ? result.railOk : result.busOk;
            netlog::record("upstream %s %s status=%d retry_s=%d checked_age_s=%lld generated_age_s=%lld stale_fixes=%u/%u snapshot_age_s=%lld",
                key, ok ? "ok" : kind, int(num(field(failure,"status"),0)), int(num(field(failure,"retrySeconds"))),
                age("checked"), age("generated"), stale, unsigned(result.vehicles.size()-start),
                (long long)time(nullptr) - result.time/1000LL);
        }
    }
    out = std::move(result);
    return true;
}
} // namespace lakes

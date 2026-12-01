#include "netlog.h"
#include "esp_heap_caps.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include <algorithm>
#include <atomic>
#include <cstdarg>
#include <cstdio>
#include <ctime>
#include <mutex>

namespace netlog {
namespace {
using Seq = unsigned long long;
struct Entry {
    unsigned long long ms;
    char text[176];
};
constexpr unsigned slots = 256;
Entry fallback[16];
Entry *history = fallback;
unsigned capacity = 16, bootId;
Seq newest = 0;
std::mutex mutex;
std::atomic<bool> dumping{false};
struct Request { char app[48]; unsigned version, boot; Seq after; } request;

void writer(void *) {
    Seq end, first;
    {
        std::lock_guard guard(mutex);
        end = newest;
        first = end > capacity ? end - capacity + 1 : 1;
    }
    const Seq after = request.boot == bootId && request.after <= end ? request.after : 0;
    wifi_ap_record_t ap{};
    const bool connected = esp_wifi_sta_get_ap_info(&ap) == ESP_OK;
    printf("NETLOG_BEGIN boot=%08x core=%u app=%s uptime_ms=%lld utc_s=%lld first=%llu last=%llu skipped=%llu wifi=%s rssi_dbm=%d heap_internal=%u\n",
           bootId, request.version, request.app, (long long)(esp_timer_get_time()/1000),
           (long long)time(nullptr), first, end, first > after + 1 ? first - after - 1 : 0,
           connected ? "associated" : "down", connected ? int(ap.rssi) : 0,
           unsigned(heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT)));
    for (Seq seq = std::max(first, after + 1); seq <= end; ++seq) {
        Entry row;
        bool retained;
        {
            std::lock_guard guard(mutex);
            retained = newest - seq < capacity;
            if (retained) row = history[(seq - 1) % capacity];
        }
        if (retained) printf("NETLOG %llu +%llums %s\n", seq, row.ms, row.text);
        else printf("NETLOG_LOST seq=%llu\n", seq);
    }
    printf("NETLOG_END boot=%08x last=%llu\n", bootId, end);
    dumping = false;
    vTaskDelete(nullptr);
}
}

void init() {
    auto *ram = static_cast<Entry *>(heap_caps_calloc(slots, sizeof(Entry), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT));
    if (ram) { history = ram; capacity = slots; }
    bootId = esp_random();
    record("boot log_capacity=%u", capacity);
}

void record(const char *format, ...) {
    Entry row{};
    va_list args;
    va_start(args, format);
    vsnprintf(row.text, sizeof row.text, format, args);
    va_end(args);
    std::lock_guard guard(mutex);
    row.ms = esp_timer_get_time()/1000;
    history[newest++ % capacity] = row;
}

void dump(const char *app, unsigned version, unsigned boot, Seq after) {
    if (dumping.exchange(true)) { puts("NETLOG_BUSY"); return; }
    snprintf(request.app, sizeof request.app, "%s", app ? app : "");
    request.version = version; request.boot = boot; request.after = after;
    // A slow serial reader must not hold the display mutex or delay the feed worker.
    if (xTaskCreate(writer, "netlog-usb", 4096, nullptr, 2, nullptr) != pdPASS) {
        dumping = false;
        puts("NETLOG_ERROR no dump task memory");
    }
}
}

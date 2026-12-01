#include "wifi.h"
#include "source.h"
#include "feed_vm.h"
#include "panel.h"
#include "esp_crt_bundle.h"
#include "feed-http.h"
#include "netlog.h"
#include "esp_log.h"
#include "esp_netif_sntp.h"
#include "core.h"
#define lvgl_port_lock(timeout) transport::lockDisplay()
#define lvgl_port_unlock() transport::unlockDisplay()
#include "esp_timer.h"
#include "esp_websocket_client.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include <atomic>
#include <memory>
#include <new>

// The Wi-Fi side never owns the serial port. All JS, including promise
// continuations, runs on one task. Only complete messages cross task boundaries.
namespace {
constexpr size_t maxBody = 512 * 1024;
struct SocketEvent { bool opened; std::string *message; };
struct Socket {
    QueueHandle_t events;
    std::atomic<bool> failed{false}, closing{false};
    std::string partial;
    bool collecting = false;
    size_t frameStart = 0;
    esp_websocket_client_handle_t client = nullptr;

    void close() {
        closing = true;
        failed = true;
        if (client) {
            esp_websocket_client_stop(client);
            esp_websocket_client_destroy(client);
            client = nullptr;
        }
        SocketEvent event;
        while (xQueueReceive(events, &event, 0)) delete event.message;
        partial.clear();
        collecting = false;
        failed = false;
        closing = false;
    }
    void post(bool opened, std::string *body = nullptr) {
        SocketEvent event{opened, body};
        // Let TCP absorb a short burst while the feed task parses a timetable.
        if (!xQueueSend(events, &event, pdMS_TO_TICKS(1000))) {
            delete body;
            netlog::record("relay local_queue_full capacity=32");
            ESP_LOGW("feed", "Relay receive queue full");
            failed = true;
        }
    }
};
void wsEvent(void *arg, esp_event_base_t, int32_t id, void *payload) {
    auto &s = *static_cast<Socket *>(arg);
    if (s.closing) return;
    if (id == WEBSOCKET_EVENT_ERROR || id == WEBSOCKET_EVENT_DISCONNECTED || id == WEBSOCKET_EVENT_CLOSED) {
        const auto *event = static_cast<const esp_websocket_event_data_t *>(payload);
        if (event) {
            const auto &err = event->error_handle;
            // The SDK only populates the TLS and socket members for transport errors,
            // often in DISCONNECTED just after the first ERROR notification.
            if (err.error_type == WEBSOCKET_ERROR_TYPE_TCP_TRANSPORT) {
                netlog::record("relay ended event=%ld upgrade_http=%d errno=%d esp_tls=%x tls=%d flags=%x",
                               long(id), err.esp_ws_handshake_status_code, err.esp_transport_sock_errno,
                               unsigned(err.esp_tls_last_esp_err), err.esp_tls_stack_err, unsigned(err.esp_tls_cert_verify_flags));
            } else {
                netlog::record("relay ended event=%ld type=%d upgrade_http=%d", long(id), int(err.error_type), err.esp_ws_handshake_status_code);
            }
        } else netlog::record("relay ended event=%ld", long(id));
        ESP_LOGW("feed", "Relay transport ended (event %ld)", long(id));
        s.failed = true;
        return;
    }
    if (s.failed) return;
    if (id == WEBSOCKET_EVENT_CONNECTED) {
        netlog::record("relay connected");
        s.post(true);
        return;
    }
    if (id != WEBSOCKET_EVENT_DATA) return;
    auto &e = *static_cast<esp_websocket_event_data_t *>(payload);
    if (e.op_code >= 8) {
        if (e.op_code == 8 && e.payload_offset == 0 && e.data_len >= 2) {
            const auto *p = reinterpret_cast<const unsigned char *>(e.data_ptr);
            netlog::record("relay peer_close code=%u", unsigned(p[0])*256+p[1]);
        }
        return;
    }
    if (e.payload_offset == 0) {
        if (e.op_code == 1 && !s.collecting) { s.collecting = true; s.partial.clear(); }
        else if (e.op_code != 0 || !s.collecting) {
            netlog::record("relay unexpected_opcode=%d", int(e.op_code));
            ESP_LOGW("feed", "Unexpected relay frame (opcode %d)", int(e.op_code));
            s.failed = true;
            return;
        }
        s.frameStart = s.partial.size();
    }
    if (!s.collecting || e.payload_offset < 0 || e.data_len < 0 || e.payload_len < 0 ||
        size_t(e.payload_offset) != s.partial.size() - s.frameStart ||
        size_t(e.payload_len) > maxBody - s.frameStart ||
        size_t(e.data_len) + size_t(e.payload_offset) > size_t(e.payload_len)) {
        netlog::record("relay invalid_frame length=%d offset=%d accumulated=%u limit=%u", e.payload_len, e.payload_offset, unsigned(s.frameStart), unsigned(maxBody));
        ESP_LOGW("feed", "Invalid relay frame (length %d, offset %d)", e.payload_len, e.payload_offset);
        s.failed = true;
        return;
    }
    if (e.data_len) s.partial.append(e.data_ptr, e.data_len);
    if (e.fin && e.payload_offset + e.data_len == e.payload_len) {
        s.collecting = false;
        auto body = new (std::nothrow) std::string(std::move(s.partial));
        if (body) s.post(false, body);
        else { netlog::record("relay message_alloc_failed"); s.failed = true; }
    }
}

void open(Socket &s) {
    esp_websocket_client_config_t cfg = {};
    cfg.uri = "wss://ws.signalmaps.co.uk/new";
    cfg.crt_bundle_attach = esp_crt_bundle_attach;
    cfg.disable_auto_reconnect = true;
    cfg.buffer_size = 8192;
    cfg.network_timeout_ms = 8000;
    s.client = esp_websocket_client_init(&cfg);
    if (!s.client || esp_websocket_register_events(s.client, WEBSOCKET_EVENT_ANY, wsEvent, &s) != ESP_OK ||
        esp_websocket_client_start(s.client) != ESP_OK) {
        netlog::record("relay client_start_failed");
        s.failed = true;
    }
}

struct Lookup { unsigned session; std::string data; };
QueueHandle_t fetches, results;
void fetchTask(void *) {
    for (;;) {
        Lookup *job;
        xQueueReceive(fetches, &job, portMAX_DELAY);
        std::string url = std::move(job->data);
        job->data.clear();
        transport::feedGet("timetable", url.c_str(), job->data, maxBody, 6500, 8000);
        xQueueSend(results, &job, portMAX_DELAY);
    }
}
void run(FeedVM &vm, Socket &s, unsigned session) {
    int current = 0;
    uint32_t drawn = 0, link = wifi_link_state();
    std::string previousStatus;
    uint32_t lastReport = 0;
    while (vm.ok) {
        const uint32_t state = wifi_link_state();
        if (state != link) {
            vm.call("closed");
            s.close();
            current = 0;
            link = state;
        }
        int wanted = vm.tick();
        if (!(state & 1)) wanted = 0;
        if (wanted != current) {
            s.close();
            current = wanted;
            if (current) { netlog::record("relay connecting generation=%d", current); open(s); }
        }
        if (s.failed) { vm.call("closed"); s.close(); current = 0; }
        SocketEvent event;
        for (int i = 0; i < 8 && current && !s.failed && xQueueReceive(s.events, &event, 0); ++i) {
            std::unique_ptr<std::string> body(event.message);
            if (event.opened) {
                ESP_LOGI("feed", "Public relay connected");
                const auto opts = vm.call("opened");
                if (esp_websocket_client_send_text(s.client, opts.data(), opts.size(), pdMS_TO_TICKS(1500)) != int(opts.size())) {
                    netlog::record("relay subscribe_send_failed");
                    s.failed = true;
                }
            } else {
                const auto start = esp_timer_get_time();
                vm.call("message", body.get());
                const auto ms = (esp_timer_get_time()-start)/1000;
                if (ms >= 1500) netlog::record("relay slow_processing bytes=%u ms=%lld queue=%u",
                    unsigned(body->size()), (long long)ms, unsigned(uxQueueMessagesWaiting(s.events)));
            }
            // The reducer closes this generation immediately after a gap or stale message.
            if (vm.tick() != current) break;
        }
        Lookup *result;
        if (xQueueReceive(results, &result, 0)) {
            std::unique_ptr<Lookup> job(result);
            if (job->session == session) vm.call("response", &job->data);
        }
        if (s.failed || wifi_link_state() != link) continue;
        const uint32_t now = esp_timer_get_time()/1000;
        if (now - drawn >= 1500) {
            if (drawn && now-drawn >= 4000) netlog::record("projection late interval_ms=%u queue=%u", unsigned(now-drawn), unsigned(uxQueueMessagesWaiting(s.events)));
            drawn = now;
            lvgl_port_lock(0);
            bool full = wifi_needs_snapshot();
            std::string watched=hemel::watchedStation();
            lvgl_port_unlock();
            vm.call("watchStation",&watched);
            const auto packet = vm.call("packet", nullptr, full);
            const auto areas=vm.call("freshAreas");
            const auto status = vm.call("status");
            const auto reason = vm.call("takeDiagnostic");
            if (!reason.empty()) netlog::record("relay %s", reason.c_str());
            if (status != previousStatus) {
                netlog::record("projection state=%s live_areas=%s", status.c_str(), areas.c_str());
                ESP_LOGI("feed", "Panel feed %s", status.c_str());
                previousStatus = status;
            }
            if (!packet.empty() && now - lastReport >= 30000) {
                lastReport = now;
                netlog::record("projection heartbeat state=%s live_areas=%s queue=%u", status.c_str(), areas.c_str(), unsigned(uxQueueMessagesWaiting(s.events)));
                ESP_LOGI("feed", "Live card check: %s [%s]", status.c_str(), vm.call("cardHeads").c_str());
            }
            if (!packet.empty()) {
                lvgl_port_lock(0);
                if (full || !wifi_needs_snapshot()) {
                    hemel::setLiveAreas(areas.c_str());
                    // A touch can change the watch while the worker builds this frame.
                    const auto end=watched==hemel::watchedStation() ? packet.size() : packet.rfind("\nA1\t");
                    wifi_packet(packet.data(),end==std::string::npos || end==packet.size()?packet.size():end+1,esp_timer_get_time()/1000);
                }
                lvgl_port_unlock();
            }
            auto url = vm.call("request");
            if (!url.empty()) {
                auto job = new (std::nothrow) Lookup{session, std::move(url)};
                if (!job || !xQueueSend(fetches, &job, 0)) {
                    netlog::record("timetable local_queue_or_alloc_failure");
                    delete job;
                    const std::string empty;
                    vm.call("response", &empty);
                }
            }
        }
        vTaskDelay(pdMS_TO_TICKS(30));
    }
    s.close();
}
void feedTask(void *) {
    // TLS certificate validity and the relay's 45-second freshness check both need UTC.
    ESP_LOGI("feed", "Waiting for network UTC");
    netlog::record("clock waiting for UTC");
    while (esp_netif_sntp_sync_wait(pdMS_TO_TICKS(15000)) != ESP_OK) vTaskDelay(pdMS_TO_TICKS(1000));
    netlog::record("clock UTC ready");
    Socket s;
    s.events = xQueueCreate(32, sizeof(SocketEvent));
    fetches = xQueueCreate(1, sizeof(Lookup *));
    results = xQueueCreate(1, sizeof(Lookup *));
    if (s.events && fetches && results && xTaskCreate(fetchTask, "rail-https", 8192, nullptr, 3, nullptr) == pdPASS) {
        for (unsigned session = 1;; ++session) {
            FeedVM vm;
            if (vm.init()) run(vm, s, session);
            netlog::record("projection VM failed session=%u", session);
            vTaskDelay(pdMS_TO_TICKS(5000));
        }
    }
    netlog::record("relay task_or_queue_alloc_failed");
    ESP_LOGW("feed", "Feed task allocation failed");
    vTaskDeleteWithCaps(nullptr);
}
}

void public_feed_start() {
    if (xTaskCreateWithCaps(feedTask, "rail-feed", 96 * 1024, nullptr, 3, nullptr, MALLOC_CAP_SPIRAM) != pdPASS) {
        netlog::record("relay worker_alloc_failed");
        ESP_LOGW("feed", "Feed stack allocation failed");
    }
}

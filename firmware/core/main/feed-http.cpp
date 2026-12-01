#include "feed-http.h"
#include "netlog.h"
#include "esp_crt_bundle.h"
#include "esp_http_client.h"
#include "esp_timer.h"
#include <charconv>
#include <cstring>
#include <strings.h>

namespace {
esp_err_t header(esp_http_client_event_t *event) {
    if (event->event_id == HTTP_EVENT_ON_HEADER && event->header_key && event->header_value &&
        !strcasecmp(event->header_key, "Retry-After")) {
        const char *value = event->header_value, *end = value + strlen(value);
        unsigned seconds;
        const auto parsed = std::from_chars(value, end, seconds);
        if (parsed.ec == std::errc{} && parsed.ptr == end && seconds <= 2147483647)
            *static_cast<int *>(event->user_data) = int(seconds);
    }
    return ESP_OK;
}
}

bool transport::feedGet(const char *label, const char *url, std::string &body, size_t limit,
                        int timeoutMs, int readBudgetMs) {
    const auto start = esp_timer_get_time();
    int retry = -1;
    esp_http_client_config_t cfg{};
    cfg.url = url;
    cfg.crt_bundle_attach = esp_crt_bundle_attach;
    cfg.disable_auto_redirect = true;
    cfg.timeout_ms = timeoutMs;
    cfg.buffer_size = 4096;
    cfg.event_handler = header;
    cfg.user_data = &retry;
    body.clear();
    auto client = esp_http_client_init(&cfg);
    if (!client) { netlog::record("http %s init_failed", label); return false; }
    const char *phase = "open";
    int http = 0;
    int rc = esp_http_client_open(client, 0);
    int64_t length = -1;
    bool ok = false;
    if (rc == ESP_OK) {
        length = esp_http_client_fetch_headers(client);
        http = esp_http_client_get_status_code(client);
        if (length < 0) { phase = "headers"; rc = int(length); }
        else if (http != 200) phase = "status";
        else if (uint64_t(length) > limit) phase = "oversize";
        else {
            const auto readStart = esp_timer_get_time();
            char buf[1536];
            for (;;) {
                if (readBudgetMs && esp_timer_get_time()-readStart >= readBudgetMs * 1000LL) {
                    phase = "read_budget"; break;
                }
                rc = esp_http_client_read(client, buf, sizeof buf);
                if (rc < 0) { phase = "read"; break; }
                if (rc == 0) {
                    ok = esp_http_client_is_complete_data_received(client) && !body.empty();
                    phase = ok ? "ok" : "incomplete";
                    break;
                }
                if (size_t(rc) > limit - body.size()) { phase = "oversize"; break; }
                body.append(buf, rc);
            }
        }
    }
    int tls = 0, flags = 0;
    const bool transportError = rc < 0 || (http <= 0 && !ok) || (!ok && !strcmp(phase, "incomplete"));
    const int err = transportError ? esp_http_client_get_errno(client) : 0;
    const int tlsErr = transportError ? esp_http_client_get_and_clear_last_tls_error(client, &tls, &flags) : 0;
    netlog::record("http %s %s status=%d bytes=%u len=%lld ms=%lld rc=%d errno=%d esp_tls=%x tls=%d flags=%x retry_s=%d",
                   label, phase, http, unsigned(body.size()), (long long)length,
                   (long long)((esp_timer_get_time()-start)/1000), rc, err, unsigned(tlsErr), tls, unsigned(flags), retry);
    esp_http_client_cleanup(client);
    if (!ok) body.clear();
    return ok;
}

#include "wifi.h"
#include "wifi-profiles.h"
#include "netlog.h"
#include "esp_event.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_netif_sntp.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/event_groups.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "nvs.h"
#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstring>
#include <mutex>

namespace {
static_assert(CONFIG_ESP_HOSTED_SDIO_BUS_WIDTH == 4 && CONFIG_ESP_HOSTED_SDIO_SLOT == 1 &&
              CONFIG_ESP_HOSTED_SDIO_PIN_CLK == 18 && CONFIG_ESP_HOSTED_SDIO_PIN_CMD == 19 &&
              CONFIG_ESP_HOSTED_SDIO_PIN_D0 == 17 && CONFIG_ESP_HOSTED_SDIO_PIN_D1 == 16 &&
              CONFIG_ESP_HOSTED_SDIO_PIN_D2 == 15 && CONFIG_ESP_HOSTED_SDIO_PIN_D3 == 14 &&
              CONFIG_ESP_HOSTED_SDIO_GPIO_RESET_SLAVE == 32);
using panel::wifi::Credentials;
using panel::wifi::Profiles;
enum class Request { Scan, Join, Rejoin };
struct Command {
    Request kind;
    Credentials credentials;
};
QueueHandle_t commands;
EventGroupHandle_t events;
constexpr EventBits_t gotIP = BIT0, lostIP = BIT1;
std::atomic<uint32_t> linkState{0};
std::atomic<bool> unavailable{false}, needsSetup{false};
std::mutex lock;
WifiStatus status;
void (*startFeed)();

void message(const char *s, bool busy = false) {
    ESP_LOGI("panel_wifi", "%s", s);
    std::lock_guard guard(lock);
    status.message = s;
    status.busy = busy;
    ++status.revision;
}
// Only the station worker and the USB provisioner write Wi-Fi profiles.
std::mutex storageLock;
esp_err_t readProfiles(nvs_handle_t n, Profiles &profiles) {
    size_t bytes = 0;
    const char *key = "wifi_saved";
    auto err = nvs_get_blob(n, key, nullptr, &bytes);
    if (err == ESP_ERR_NVS_NOT_FOUND) {
        key = "wifi"; // Read the existing single-network record on upgrade.
        err = nvs_get_blob(n, key, nullptr, &bytes);
    }
    if (err == ESP_ERR_NVS_NOT_FOUND) return ESP_OK;
    if (err != ESP_OK) return err;
    if (!bytes || bytes % sizeof(Credentials)) return ESP_ERR_INVALID_SIZE;
    Profiles loaded(bytes / sizeof(Credentials));
    if ((err = nvs_get_blob(n, key, loaded.data(), &bytes)) != ESP_OK) return err;
    if (std::any_of(loaded.begin(), loaded.end(), [](const auto &entry) { return !entry.ssid[0]; }))
        return ESP_ERR_INVALID_ARG;
    profiles = std::move(loaded);
    return ESP_OK;
}
Profiles savedNetworks() {
    std::lock_guard guard(storageLock);
    Profiles profiles;
    nvs_handle_t n;
    if (nvs_open("hemel", NVS_READONLY, &n) == ESP_OK) {
        readProfiles(n, profiles);
        nvs_close(n);
    }
    return profiles;
}
bool store(const Credentials &c, bool confirmed, Profiles *updated = nullptr) {
    std::lock_guard guard(storageLock);
    nvs_handle_t n;
    if (nvs_open("hemel", NVS_READWRITE, &n) != ESP_OK) return false;
    Profiles profiles;
    auto err = readProfiles(n, profiles);
    if (err == ESP_OK && panel::wifi::remember(profiles, c, confirmed)) {
        err = nvs_set_blob(n, "wifi_saved", profiles.data(), profiles.size() * sizeof(Credentials));
        if (err == ESP_OK) err = nvs_commit(n);
    }
    nvs_close(n);
    if (err == ESP_OK && updated) *updated = std::move(profiles);
    return err == ESP_OK;
}
void event(void *, esp_event_base_t base, int32_t id, void *data) {
    bool up = base == IP_EVENT && id == IP_EVENT_STA_GOT_IP;
    linkState.store(((linkState.load() + 2u) & ~1u) | unsigned(up));
    if (up) netlog::record("wifi got_ip link=%u", unsigned(linkState.load()));
    else {
        auto *event = static_cast<wifi_event_sta_disconnected_t *>(data);
        netlog::record("wifi disconnected reason=%d rssi_dbm=%d link=%u", event ? event->reason : -1,
                       event ? event->rssi : 0, unsigned(linkState.load()));
    }
    xEventGroupSetBits(events, up ? gotIP : lostIP);
}
bool associatedWith(const Credentials &c) {
    wifi_ap_record_t ap{};
    return esp_wifi_sta_get_ap_info(&ap) == ESP_OK &&
           strncmp(reinterpret_cast<const char *>(ap.ssid), reinterpret_cast<const char *>(c.ssid),
                   sizeof(c.ssid)) == 0;
}
bool configure(const Credentials &c) {
    wifi_config_t cfg{};
    memcpy(cfg.sta.ssid, c.ssid, sizeof(c.ssid));
    memcpy(cfg.sta.password, c.pass, sizeof(c.pass));
    cfg.sta.threshold.authmode = c.pass[0] ? WIFI_AUTH_WPA2_PSK : WIFI_AUTH_OPEN;
    return esp_wifi_set_config(WIFI_IF_STA, &cfg) == ESP_OK;
}
bool connect(const Credentials &c) {
    return configure(c) && esp_wifi_connect() == ESP_OK;
}
void disconnect() {
    xEventGroupClearBits(events, gotIP | lostIP);
    if (esp_wifi_disconnect() == ESP_OK)
        xEventGroupWaitBits(events, lostIP, pdTRUE, pdFALSE, pdMS_TO_TICKS(1600));
    xEventGroupClearBits(events, gotIP | lostIP);
}
bool isSaved(const Profiles &profiles, const WifiNetwork &network) {
    const auto *c = panel::wifi::find(profiles, network.ssid);
    return c && bool(c->pass[0]) == network.secured;
}
void scan(const Profiles &profiles) {
    wifi_scan_config_t cfg{};
    if (esp_wifi_scan_start(&cfg, true) != ESP_OK) {
        message("Scan failed. Tap Scan again.");
        return;
    }
    uint16_t count = 0;
    if (esp_wifi_scan_get_ap_num(&count) != ESP_OK) {
        esp_wifi_clear_ap_list();
        message("Could not read networks.");
        return;
    }
    std::vector<wifi_ap_record_t> records(count);
    if (count && esp_wifi_scan_get_ap_records(&count, records.data()) != ESP_OK) {
        esp_wifi_clear_ap_list();
        message("Could not read networks.");
        return;
    }
    std::vector<WifiNetwork> list;
    for (const auto &ap : records) {
        std::string name(reinterpret_cast<const char *>(ap.ssid),
                         strnlen(reinterpret_cast<const char *>(ap.ssid), 32));
        if (!name.empty() &&
            std::none_of(list.begin(), list.end(), [&](const auto &v) { return v.ssid == name; }))
            list.push_back({name, ap.authmode != WIFI_AUTH_OPEN});
    }
    std::lock_guard guard(lock);
    for (auto &network : list) network.saved = isSaved(profiles, network);
    status.networks = std::move(list);
    ESP_LOGI("panel_wifi", "Scan found %u network names", unsigned(status.networks.size()));
    status.message = status.networks.empty() ? "No networks found." : "Choose a network.";
    status.busy = false;
    ++status.revision;
}
void worker(void *) {
    auto saved = savedNetworks();
    size_t nextSaved = 0;
    Credentials candidate{};
    if (!saved.empty()) candidate = saved[nextSaved++];
    wifi_init_config_t init = WIFI_INIT_CONFIG_DEFAULT();
    const bool initialized = esp_netif_init() == ESP_OK && esp_event_loop_create_default() == ESP_OK &&
        esp_netif_create_default_wifi_sta() &&
        esp_event_handler_register(WIFI_EVENT, WIFI_EVENT_STA_DISCONNECTED, event, nullptr) == ESP_OK &&
        esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, event, nullptr) == ESP_OK &&
        esp_wifi_init(&init) == ESP_OK && esp_wifi_set_storage(WIFI_STORAGE_RAM) == ESP_OK &&
        esp_wifi_set_mode(WIFI_MODE_STA) == ESP_OK;
    bool attempting = initialized && candidate.ssid[0] && configure(candidate);
    if (!initialized || esp_wifi_start() != ESP_OK) {
        needsSetup = unavailable = true;
        netlog::record("wifi hardware init failed");
        message("Wi-Fi hardware unavailable.");
        vTaskDelete(nullptr);
        return;
    }
    // ESP-Hosted automatically connects on STA_START. Give that attempt time
    // to acquire a DHCP lease before the worker retries the saved profile.
    needsSetup = saved.empty();
    bool started = false, trial = false;
    constexpr int64_t joinTimeout = 60000;
    int64_t nextSample = 0;
    int64_t retry = 0, deadline = esp_timer_get_time() / 1000 + joinTimeout;
    message(!saved.empty() ? "Connecting to saved network..." : "Choose a Wi-Fi network.");
    for (;;) {
        const int64_t now = esp_timer_get_time() / 1000;
        EventBits_t bits = xEventGroupClearBits(events, gotIP | lostIP);
        if ((bits & gotIP) && (linkState.load() & 1)) {
            if (attempting && !associatedWith(candidate)) continue;
            needsSetup = false;
            ESP_LOGI("panel_wifi", "Station obtained an IP address");
            if (attempting) {
                const bool stored = store(candidate, true, &saved);
                std::lock_guard guard(lock);
                for (auto &network : status.networks) network.saved = isSaved(saved, network);
                if (!stored) status.message = "Connected, but could not save network.";
                else if (trial) status.message = "Connected. Network saved.";
                else if (status.message.find("previous network") == std::string::npos)
                    status.message = "Connected.";
                status.busy = false;
                ++status.revision;
            }
            nextSaved = 0;
            attempting = trial = false;
            candidate = {};
            if (!started) {
                esp_sntp_config_t clock = ESP_NETIF_SNTP_DEFAULT_CONFIG("pool.ntp.org");
                const auto result = esp_netif_sntp_init(&clock);
                netlog::record("clock sntp_init=%s", esp_err_to_name(result));
                if (result == ESP_OK) {
                    startFeed();
                    started = true;
                }
            }
        } else if ((bits & lostIP) || (attempting && now >= deadline)) {
            // Open first-run setup only after trying every remembered location.
            if (saved.empty() || (!trial && attempting && nextSaved == saved.size())) needsSetup = true;
            if (attempting && !(bits & lostIP))
                disconnect();
            if (!attempting && !trial && !saved.empty())
                message("Connection lost. Reconnecting...");
            if (trial) {
                nextSaved = 0;
                message(!saved.empty() ? "Could not join. Restoring previous network."
                                      : "Could not join. Check the name and password.");
            }
            candidate = {};
            trial = false;
            attempting = false;
            retry = now + 1500;
        }
        if ((linkState.load() & 1) && now >= nextSample) {
            nextSample = now + 60000;
            wifi_ap_record_t ap{};
            if (esp_wifi_sta_get_ap_info(&ap) == ESP_OK)
                netlog::record("wifi sample rssi_dbm=%d channel=%u heap_internal=%u", int(ap.rssi),
                               unsigned(ap.primary), unsigned(heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT)));
        }
        Command cmd{};
        if (xQueueReceive(commands, &cmd, pdMS_TO_TICKS(150))) {
            if (cmd.kind == Request::Scan) {
                if (attempting) {
                    disconnect();
                    attempting = false;
                }
                scan(saved);
                retry = now + 1500;
            } else {
                Credentials requested = cmd.credentials;
                if (cmd.kind == Request::Rejoin) {
                    const auto *known = panel::wifi::find(saved, requested.name());
                    if (!known) {
                        message("Saved network unavailable. Scan again.");
                        continue;
                    }
                    requested = *known;
                }
                disconnect();
                candidate = requested;
                trial = attempting = true;
                deadline = now + joinTimeout;
                if (!connect(candidate))
                    deadline = now;
            }
        } else if (!(linkState.load() & 1) && !attempting && !saved.empty() && now >= retry) {
            if (nextSaved >= saved.size()) nextSaved = 0;
            candidate = saved[nextSaved++];
            attempting = true;
            deadline = connect(candidate) ? now + joinTimeout : now;
        }
    }
}
bool request(const Command &cmd, const char *msg) {
    std::lock_guard guard(lock);
    if (unavailable || !commands || status.busy || !xQueueSend(commands, &cmd, 0))
        return false;
    status.busy = true;
    status.message = msg;
    ++status.revision;
    return true;
}
bool decode(std::string_view value, uint8_t *out, size_t max) {
    if (value.size() % 2 || value.size() / 2 > max)
        return false;
    auto digit = [](char c) {
        return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1;
    };
    for (size_t i = 0; i < value.size(); i += 2) {
        int high = digit(value[i]), low = digit(value[i + 1]);
        if (high < 0 || low < 0 || (!high && !low))
            return false;
        out[i / 2] = high * 16 + low;
    }
    return true;
}
} // namespace
bool wifi_needs_setup() { return needsSetup.load(); }
uint32_t wifi_link_state() { return linkState.load(); }
WifiStatus wifi_status() {
    std::lock_guard guard(lock);
    return status;
}
unsigned wifi_revision() {
    std::lock_guard guard(lock);
    return status.revision;
}
void wifi_start(void (*onFirstConnection)()) {
    startFeed = onFirstConnection;
    events = xEventGroupCreate();
    commands = xQueueCreate(1, sizeof(Command));
    if (!events || !commands || xTaskCreate(worker, "station", 8192, nullptr, 4, nullptr) != pdPASS) {
        needsSetup = unavailable = true;
        message("Wi-Fi unavailable.");
    }
}
bool wifi_scan() { return request({Request::Scan, {}}, "Scanning..."); }
bool wifi_join(std::string_view ssid, std::string_view password) {
    Command cmd{Request::Join, {}};
    if (ssid.empty() || ssid.size() > sizeof(cmd.credentials.ssid) ||
        password.size() > sizeof(cmd.credentials.pass))
        return false;
    memcpy(cmd.credentials.ssid, ssid.data(), ssid.size());
    memcpy(cmd.credentials.pass, password.data(), password.size());
    return request(cmd, "Connecting...");
}
bool wifi_join_saved(std::string_view ssid) {
    Command cmd{Request::Rejoin, {}};
    if (ssid.empty() || ssid.size() > sizeof(cmd.credentials.ssid)) return false;
    memcpy(cmd.credentials.ssid, ssid.data(), ssid.size());
    return request(cmd, "Connecting to saved network...");
}
void wifi_save(std::string_view command) {
    command.remove_prefix(3);
    const auto tab = command.find('\t');
    Credentials c{};
    bool ok = tab != command.npos && tab && decode(command.substr(0, tab), c.ssid, sizeof(c.ssid)) &&
              decode(command.substr(tab + 1), c.pass, sizeof(c.pass)) && store(c, false);
    puts(ok ? "HEMEL_WIFI_SAVED" : "HEMEL_WIFI_INVALID");
}

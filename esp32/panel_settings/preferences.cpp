#include "preferences.h"
#include "driver/ledc.h"
#include "driver/gpio.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "nvs.h"
#include "nvs_flash.h"
#include <algorithm>
#include <atomic>
#include <ctime>
#include <mutex>

namespace panel {
namespace {
std::atomic<Sound> mode{Sound::All};
std::atomic<unsigned> gain{100};
unsigned light = 100;
NightBacklight night;
QuietWindows quiet;
std::mutex quietMutex; // Shared by the display and horn playback tasks.
int applied = -1;
int64_t nextCheckMs = 0;
bool pwm;
constexpr auto speed = LEDC_LOW_SPEED_MODE;
constexpr auto channel = LEDC_CHANNEL_0;
int localMinute() {
    const time_t now = time(nullptr);
    tm local{};
    if (now < 1700000000 || !localtime_r(&now, &local)) return -1;
    return local.tm_hour * 60 + local.tm_min;
}
unsigned scheduledLevel(unsigned normal, int64_t uptimeMs) {
    if (!night.schedule.enabled) return normal;
    return night.level(normal, localMinute(), uptimeMs);
}
bool applyLevel(unsigned value) {
    if (!pwm)
        return false;
    if (applied == int(value)) return true;
    if (value == 100) {
        if (ledc_stop(speed, channel, 1) != ESP_OK)
            return false;
    } else if (ledc_set_duty(speed, channel, 1024 * value / 100) != ESP_OK ||
               ledc_update_duty(speed, channel) != ESP_OK)
        return false;
    applied = value;
    return true;
}
} // namespace
Sound sound() { return mode.load(); }
unsigned volume() { return gain.load(); }
unsigned brightness() { return light; }
void setSound(Sound value) { mode = value; }
void setVolume(unsigned value) { gain = std::min(value, 100u); }
bool setBrightness(unsigned value) {
    value = std::clamp(value, 10u, 100u);
    if (!applyLevel(scheduledLevel(value, esp_timer_get_time() / 1000))) return false;
    light = value;
    return true;
}
DailyWindow nightSchedule() { return night.schedule; }
void setNightSchedule(DailyWindow schedule) {
    if (!schedule.valid()) return;
    night.schedule = schedule;
    nextCheckMs = 0;
    pollBacklight();
}
void backlightTouch(bool down) {
    night.touch(down, esp_timer_get_time() / 1000);
    if (down) applyLevel(light);
}
void pollBacklight() {
    const int64_t now = esp_timer_get_time() / 1000;
    if (now < nextCheckMs) return;
    nextCheckMs = now + 1000;
    applyLevel(scheduledLevel(light, now));
}
QuietWindows quietWindows() {
    std::lock_guard<std::mutex> lock(quietMutex);
    return quiet;
}
void setQuietWindow(unsigned index, DailyWindow window) {
    if (index >= quiet.size() || !window.valid()) return;
    std::lock_guard<std::mutex> lock(quietMutex);
    quiet[index] = window;
}
bool quietNow() {
    const auto windows = quietWindows();
    return quietAt(windows, localMinute());
}
void loadPreferences() {
    if (nvs_flash_init() != ESP_OK) {
        ESP_LOGW("settings", "Preferences unavailable");
        return;
    }
    nvs_handle_t n;
    if (nvs_open("hemel", NVS_READONLY, &n) != ESP_OK)
        return;
    uint8_t v;
    if (nvs_get_u8(n, "horn_mode", &v) == ESP_OK && v <= uint8_t(Sound::All))
        mode = Sound(v);
    if (nvs_get_u8(n, "horn_volume", &v) == ESP_OK && v <= 100)
        gain = v;
    if (nvs_get_u8(n, "backlight", &v) == ESP_OK && v >= 10 && v <= 100)
        light = v;
    DailyWindow saved;
    size_t size = sizeof saved;
    if (nvs_get_blob(n, "night_dim", &saved, &size) == ESP_OK && size == sizeof saved && saved.valid())
        night.schedule = saved;
    QuietWindows windows;
    size = sizeof windows;
    if (nvs_get_blob(n, "quiet_windows", &windows, &size) == ESP_OK && size == sizeof windows) {
        for (unsigned i = 0; i < windows.size(); ++i) setQuietWindow(i, windows[i]);
    }
    nvs_close(n);
}
bool savePreferences() {
    nvs_handle_t n;
    if (nvs_open("hemel", NVS_READWRITE, &n) != ESP_OK)
        return false;
    const auto windows = quietWindows();
    bool ok = nvs_set_u8(n, "horn_mode", uint8_t(sound())) == ESP_OK &&
              nvs_set_u8(n, "horn_volume", volume()) == ESP_OK &&
              nvs_set_u8(n, "backlight", light) == ESP_OK &&
              nvs_set_blob(n, "night_dim", &night.schedule, sizeof night.schedule) == ESP_OK &&
              nvs_set_blob(n, "quiet_windows", &windows, sizeof windows) == ESP_OK &&
              nvs_commit(n) == ESP_OK;
    nvs_close(n);
    if (ok)
        ESP_LOGI("settings", "Saved horn mode %u, volume %u%%, backlight %u%%", unsigned(sound()), volume(),
                 brightness());
    return ok;
}
bool gateBacklight(bool off) {
    if (!pwm) return gpio_set_level(GPIO_NUM_31, off ? 0 : 1) == ESP_OK;
    if (!off) return applyLevel(scheduledLevel(light, esp_timer_get_time() / 1000));
    applied = -1;
    return ledc_stop(speed, channel, 0) == ESP_OK;
}
void startBacklight() {
    ledc_timer_config_t timer{};
    timer.speed_mode = speed;
    timer.timer_num = LEDC_TIMER_0;
    timer.freq_hz = 30000;
    timer.duty_resolution = LEDC_TIMER_10_BIT;
    timer.clk_cfg = LEDC_AUTO_CLK;
    ledc_channel_config_t out{};
    out.gpio_num = 31;
    out.speed_mode = speed;
    out.channel = channel;
    out.timer_sel = timer.timer_num;
    out.duty = 1023 * scheduledLevel(light, esp_timer_get_time() / 1000) / 100;
    pwm = ledc_timer_config(&timer) == ESP_OK && ledc_channel_config(&out) == ESP_OK;
    if (!setBrightness(light)) {
        // Keep the settings accessible even if PWM initialization fails.
        ESP_LOGW("settings", "Backlight dimming unavailable");
        gpio_reset_pin(GPIO_NUM_31);
        gpio_set_level(GPIO_NUM_31, 1);
        gpio_set_direction(GPIO_NUM_31, GPIO_MODE_OUTPUT);
        light = 100;
    }
    ESP_LOGI("settings", "Applied horn mode %u, volume %u%%, backlight %u%%", unsigned(sound()), volume(),
             brightness());
}
} // namespace panel

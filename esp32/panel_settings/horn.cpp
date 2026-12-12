#include "preferences.h"
#include "horn_pcm.h"
#include "driver/gpio.h"
#include "driver/i2s_std.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include <algorithm>
#include <cmath>
#include <atomic>
#include <cstdlib>
#include <memory>

namespace {
extern const uint8_t wavStart[] asm("_binary_train_horn_wav_start");
extern const uint8_t wavEnd[] asm("_binary_train_horn_wav_end");
extern const uint8_t busStart[] asm("_binary_bus_alert_wav_start");
extern const uint8_t busEnd[] asm("_binary_bus_alert_wav_end");
constexpr unsigned block = 128;
struct Entry {
    uint32_t tick;
    hemel::Direction direction;
    bool bookedStop, bus;
    uint8_t *wave = nullptr;
    unsigned frames = 0;
    uint32_t generation = 0;
};
constexpr gpio_num_t mute = GPIO_NUM_30;
std::atomic<uint32_t> replayGeneration{0};
QueueHandle_t entries;
i2s_chan_handle_t tx;

bool play(const Entry &entry, unsigned volume) {
    int16_t pcm[block * 2];
    const auto *samples = (entry.wave ? entry.wave : entry.bus ? busStart : wavStart) + horn::headerBytes;
    const auto frameBytes = entry.bus ? sizeof(int16_t) : horn::bytesPerFrame;
    const unsigned frames = entry.wave ? entry.frames : ((entry.bus ? busEnd : wavEnd) - samples) / frameBytes;
    for (unsigned offset = 0; offset < frames; offset += block) {
        if (panel::quietNow() || (entry.wave && entry.generation != replayGeneration.load())) break;
        const unsigned n = std::min(block, frames - offset);
        if (entry.bus) horn::renderMono(samples, offset, n, pcm);
        else horn::render(samples, entry.direction, offset, n, pcm);
        if (volume < 100)
            for (unsigned i = 0; i < n * 2; ++i)
                pcm[i] = int(pcm[i]) * int(volume) / 100;
        size_t wrote;
        if (i2s_channel_write(tx, pcm, n * 4, &wrote, 250) != ESP_OK || wrote != n * 4)
            return false;
    }
    return true;
}

void playback(void *) {
    Entry entry;
    for (;;) {
        xQueueReceive(entries, &entry, portMAX_DELAY);
        // Replay samples are unpacked on demand. Release even skipped or interrupted alerts.
        std::unique_ptr<uint8_t, decltype(&free)> wave(entry.wave, &free);
        const auto mode = panel::sound();
        const auto gain = panel::volume();
        if (!gain || mode == panel::Sound::Off || (mode == panel::Sound::Stops && !entry.bookedStop) || panel::quietNow())
            continue;
        if (xTaskGetTickCount() - entry.tick > pdMS_TO_TICKS(entry.bus ? 30000 : 3500))
            continue;
        if (i2s_channel_enable(tx) != ESP_OK) {
            ESP_LOGW("horn", "Speaker clock unavailable");
            continue;
        }
        gpio_set_level(mute, 0);
        const bool ok = play(entry, gain);
        gpio_set_level(mute, 1);
        i2s_channel_disable(tx);
        if (ok)
            ESP_LOGI("horn", "%s alert played",
                     entry.bus ? "Bus" : entry.direction == hemel::Direction::Down ? "Down train" : "Up train");
        else
            ESP_LOGW("horn", "I2S output interrupted");
    }
}
} // namespace

void panel::hornInit() {
    gpio_set_level(mute, 1);
    gpio_set_direction(mute, GPIO_MODE_OUTPUT);
    i2s_chan_config_t chan = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_1, I2S_ROLE_MASTER);
    chan.auto_clear = true;
    chan.dma_desc_num = 4;
    chan.dma_frame_num = block;
    i2s_std_config_t fmt = {};
    fmt.clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(horn::rate);
    fmt.slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO);
    fmt.gpio_cfg.mclk = I2S_GPIO_UNUSED;
    fmt.gpio_cfg.bclk = GPIO_NUM_22;
    fmt.gpio_cfg.ws = GPIO_NUM_21;
    fmt.gpio_cfg.dout = GPIO_NUM_23;
    fmt.gpio_cfg.din = I2S_GPIO_UNUSED;
    if (i2s_new_channel(&chan, &tx, nullptr) == ESP_OK && i2s_channel_init_std_mode(tx, &fmt) == ESP_OK) {
        entries = xQueueCreate(8, sizeof(Entry));
        if (entries && xTaskCreate(playback, "horn", 4096, nullptr, 4, nullptr) == pdPASS)
            return;
    }
    entries = nullptr;
    ESP_LOGW("horn", "Speaker unavailable");
}
void panel::busAlert() {
    const Entry entry{xTaskGetTickCount(), hemel::Direction::Down, true, true};
    if (entries && sound() != Sound::Off && volume() && !quietNow())
        xQueueSend(entries, &entry, 0);
}
void panel::trainHorn(bool down, bool bookedStop) {
    if (sound() == Sound::Off || !volume() || (sound() == Sound::Stops && !bookedStop) || quietNow())
        return;
    const Entry entry{xTaskGetTickCount(), down ? hemel::Direction::Down : hemel::Direction::Up,
                      bookedStop, false};
    if (entries)
        xQueueSend(entries, &entry, 0);
}

void panel::replayHorn(bool down, bool bookedStop, uint8_t *wave, unsigned frames) {
    const Entry entry{xTaskGetTickCount(), down ? hemel::Direction::Down : hemel::Direction::Up,
                      bookedStop, false, wave, frames, replayGeneration.load()};
    if (!entries || xQueueSend(entries, &entry, 0) != pdTRUE) free(wave);
}
void panel::stopReplayHorn() { ++replayGeneration; }

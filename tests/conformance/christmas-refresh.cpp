#include "panel.h"
#include <cstdio>
#include <vector>

int main() {
    lv_init();
    const int width = hemel::width(), height = hemel::height();
    auto *display = lv_display_create(width, height);
    std::vector<uint32_t> pixels(width * height / 2);
    lv_display_set_color_format(display, LV_COLOR_FORMAT_RGB565);
    lv_display_set_buffers(display, pixels.data(), nullptr, pixels.size() * sizeof(uint32_t),
                           LV_DISPLAY_RENDER_MODE_FULL);
    static unsigned frames = 0;
    lv_display_set_flush_cb(display, [](lv_display_t *d, const lv_area_t *, uint8_t *) {
        ++frames;
        lv_display_flush_ready(d);
    });
    if (!hemel::attach(display)) return 1;
    hemel::replay(hemel::Sample::Christmas);
    hemel::seek(0, 0);
    lv_refr_now(display);
    frames = 0;
    // The first train move is at 3 s. Snow alone must never request a full frame.
    for (unsigned ms = 100; ms < 3000; ms += 100) {
        hemel::seek(ms, ms);
        lv_refr_now(display);
    }
    if (frames) {
        std::fprintf(stderr, "%u extra full-frame flushes between train movements\n", frames);
        return 1;
    }
    hemel::seek(3000, 3000);
    lv_refr_now(display);
    return frames == 1 ? 0 : 1;
}

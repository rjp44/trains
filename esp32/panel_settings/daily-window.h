#pragma once
#include <cstdint>
#include <array>

namespace panel {
// Persist the range and its enable flag as one NVS record.
struct DailyWindow {
    uint16_t from = 22 * 60, to = 7 * 60, enabled = 0;

    bool valid() const { return from < 1440 && to < 1440 && enabled <= 1; }
    bool includes(int minute) const {
        if (!enabled || minute < 0) return false;
        if (from > to) return minute >= from || minute < to;
        return minute >= from && minute < to;
    }
};

constexpr unsigned maxQuietWindows = 3;
using QuietWindows = std::array<DailyWindow, maxQuietWindows>;
inline bool quietAt(const QuietWindows &windows, int minute) {
    for (const auto &window : windows)
        if (window.includes(minute)) return true;
    return false;
}
} // namespace panel

#pragma once
#include "daily-window.h"

namespace panel {
struct NightBacklight {
    DailyWindow schedule;
    void touch(bool down, int64_t uptimeMs) {
        if (down || touching) awakeUntil = uptimeMs + 5 * 60 * 1000;
        touching = down;
    }
    unsigned level(unsigned normal, int minute, int64_t uptimeMs) const {
        return !touching && uptimeMs >= awakeUntil && schedule.includes(minute) ? 5 : normal;
    }

private:
    bool touching = false;
    int64_t awakeUntil = 0;
};
} // namespace panel

#pragma once
#include "direction.h"
#include <algorithm>
#include <cstdint>
#include <cstring>

namespace horn {
constexpr unsigned rate = 16000;
constexpr unsigned headerBytes = 44; // Canonical stereo PCM16 WAVE produced by tools/render-horn.py.
constexpr unsigned bytesPerFrame = 4;

inline void render(const uint8_t *samples, hemel::Direction direction, unsigned start,
                   unsigned count, int16_t *stereo) {
    // Both the ESP32-P4 and the host simulator use little-endian samples.
    std::memcpy(stereo, samples + start * bytesPerFrame, count * bytesPerFrame);
    if (direction == hemel::Direction::Up) {
        for (unsigned i = 0; i < count; ++i)
            std::swap(stereo[2*i], stereo[2*i+1]);
    }
}
} // namespace horn

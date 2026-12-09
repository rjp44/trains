#pragma once
#include "direction.h"
#include <algorithm>
#include <cstdint>
#include <cstring>

namespace horn {
constexpr unsigned rate = 16000;
constexpr unsigned headerBytes = 44; // Both embedded PCM16 WAVs use a canonical header.
constexpr unsigned bytesPerFrame = 4;

inline void renderMono(const uint8_t *samples, unsigned start, unsigned count, int16_t *stereo) {
    for (unsigned i = 0; i < count; ++i) {
        int16_t value;
        std::memcpy(&value, samples + (start + i) * sizeof(value), sizeof(value));
        stereo[2*i] = stereo[2*i+1] = value;
    }
}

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

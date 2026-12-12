#pragma once
#include "direction.h"
#include <algorithm>
#include <cstdint>
#include <cstring>

namespace horn {
constexpr unsigned rate = 16000;
constexpr unsigned headerBytes = 44; // Both embedded PCM16 WAVs use a canonical header.
constexpr unsigned bytesPerFrame = 4;

// Package alerts use the same canonical little-endian PCM16 format as the shared horn.
inline bool validStereoWave(const uint8_t *p, size_t size) {
    if (!p || size <= headerBytes || (size - headerBytes) % bytesPerFrame) return false;
    auto u32 = [&](unsigned i) {
        return uint32_t(p[i]) | (uint32_t(p[i+1]) << 8) | (uint32_t(p[i+2]) << 16) | (uint32_t(p[i+3]) << 24);
    };
    return !memcmp(p, "RIFF", 4) && u32(4) == size - 8 && !memcmp(p+8, "WAVEfmt ", 8) &&
           u32(16) == 16 && u32(20) == 0x00020001 && u32(24) == rate && u32(28) == rate*bytesPerFrame &&
           u32(32) == 0x00100004 && !memcmp(p+36, "data", 4) && u32(40) == size-headerBytes;
}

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

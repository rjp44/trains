#include "horn_pcm.h"
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iterator>
#include <string_view>
#include <vector>

namespace {
using Samples = std::vector<int16_t>;
bool busClipPlaysInStereo() {
    std::ifstream file(BUS_ALERT_FILE, std::ios::binary);
    const std::vector<uint8_t> wav{std::istreambuf_iterator<char>(file), {}};
    if (wav.size() <= horn::headerBytes || std::memcmp(wav.data()+36, "data", 4)) return false;
    auto le16 = [&](size_t n) { return wav[n] | unsigned(wav[n+1]) << 8; };
    if (le16(20) != 1 || le16(22) != 1 || le16(24) != horn::rate || le16(26) != 0 || le16(34) != 16)
        return false;
    const auto *samples = wav.data() + horn::headerBytes;
    unsigned frames = (wav.size() - horn::headerBytes) / sizeof(int16_t);
    if (frames != 12 * horn::rate) return false;
    for (unsigned offset = 0; offset < frames; offset += 128) {
        int16_t stereo[256];
        unsigned n = std::min(128u, frames-offset);
        horn::renderMono(samples, offset, n, stereo);
        for (unsigned i = 0; i < n; ++i)
            if (stereo[2*i] != stereo[2*i+1] ||
                std::memcmp(&stereo[2*i], samples + 2*(offset+i), sizeof(int16_t))) return false;
    }
    return true;
}
double energy(const Samples &pcm, unsigned ch, unsigned first, unsigned count) {
    double sum = 0;
    for (unsigned i = first; i < first + count; ++i) {
        double sample = pcm[2*i + ch];
        sum += sample * sample;
    }
    return sum / count;
}
// Fraction of sample power in a single Fourier bin over a 100 ms window.
double partial(const Samples &pcm, unsigned ch, unsigned first, double hz) {
    constexpr unsigned count = horn::rate / 10;
    double x = 0, y = 0;
    for (unsigned i = 0; i < count; ++i) {
        const double angle = 6.283185307179586 * hz * i / horn::rate;
        const int value = pcm[2*(first+i) + ch];
        x += value * std::cos(angle);
        y += value * std::sin(angle);
    }
    return 2 * (x*x + y*y) / (count*count*energy(pcm, ch, first, count));
}
bool tonalRelease(const Samples &pcm, unsigned ch, unsigned start, unsigned tail, double hz) {
    constexpr unsigned window = horn::rate / 10;
    const double power = energy(pcm,ch,tail,window);
    if (power <= 0 || power > .01 * energy(pcm,ch,start,window)) return false;
    // The pitch drops about 1.2% as the valve closes. Both tails should still
    // be dominated by those harmonics, even when they are very quiet.
    double pitched = 0;
    for (int h = 1; h <= 5; ++h) pitched += partial(pcm,ch,tail,hz*.988*h);
    return pitched > .65;
}
}

int main(int argc, char **argv) {
    if (!busClipPlaysInStereo()) return 1;
    std::ifstream file(HORN_FILE, std::ios::binary);
    const std::vector<uint8_t> wav{std::istreambuf_iterator<char>(file), {}};
    if (wav.size() < horn::headerBytes || std::memcmp(wav.data(), "RIFF", 4) ||
        std::memcmp(wav.data()+8, "WAVEfmt ", 8) || std::memcmp(wav.data()+36, "data", 4)) return 1;
    auto le = [&](unsigned offset, unsigned bytes) {
        unsigned value = 0;
        for (unsigned b = 0; b < bytes; ++b) value |= unsigned(wav[offset+b]) << (8*b);
        return value;
    };
    const unsigned bytes = le(40,4), frames = bytes / horn::bytesPerFrame;
    if (le(16,4) != 16 || le(20,2) != 1 || le(22,2) != 2 || le(24,4) != horn::rate ||
        le(32,2) != horn::bytesPerFrame || le(34,2) != 16 || bytes % horn::bytesPerFrame ||
        bytes + horn::headerBytes != wav.size() || frames < horn::rate * 16/10) return 1;
    Samples down(frames*2), up(frames*2);
    for (unsigned start = 0; start < frames; start += 128) {
        const unsigned n = std::min(128u, frames - start);
        horn::render(wav.data()+horn::headerBytes, hemel::Direction::Down, start, n, down.data()+2*start);
        horn::render(wav.data()+horn::headerBytes, hemel::Direction::Up, start, n, up.data()+2*start);
    }
    int peak = 0;
    for (unsigned i = 0; i < frames; ++i) {
        if (down[2*i] != up[2*i+1] || down[2*i+1] != up[2*i]) return 1;
        peak = std::max({peak, std::abs(int(down[2*i])), std::abs(int(down[2*i+1]))});
    }
    constexpr unsigned high = horn::rate * 14/100, low = horn::rate * 62/100;
    if (peak < 2500 || peak > 5400 || energy(down,1,0,horn::rate*4/10) != 0 ||
        energy(down,0,frames-1024,1024) != 0 || energy(down,1,frames-1024,1024) != 0 ||
        partial(down,0,high,660) < .15 || partial(down,0,high,1320) < .15 ||
        partial(down,1,low,370) < .035 || partial(down,1,low,1110) < .30) return 1;
    if (!tonalRelease(down,0,high,horn::rate*65/100,660) ||
        !tonalRelease(down,1,low,horn::rate*130/100,370)) return 1;
    std::fprintf(stderr, "660/370 Hz, tonal release, direction and DMA drain verified, peak %d/32768\n", peak);
    if (argc == 2) {
        const auto &pcm = std::string_view(argv[1]) == "up" ? up : down;
        return std::fwrite(pcm.data(), sizeof(int16_t), pcm.size(), stdout) != pcm.size();
    }
    return 0;
}

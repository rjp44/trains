#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>
#include <string_view>

namespace lakes::bus {
struct Vertex {
    int16_t x, y;
    float distance;
};
static_assert(sizeof(Vertex) == 8);
struct Path {
    const Vertex *points;
    unsigned count;
    float length() const { return points[count - 1].distance; }
};
struct Point {
    float x, y;
};
inline Point pointAt(Path path, float distance) {
    auto end = path.points + path.count;
    auto b = std::lower_bound(path.points + 1, end - 1, distance,
                              [](const Vertex &v, float d) { return v.distance < d; });
    const auto &a = b[-1];
    const float t = std::clamp((distance - a.distance) / (b->distance - a.distance), 0.f, 1.f);
    return {(a.x + t * (b->x - a.x)) / 8, (a.y + t * (b->y - a.y)) / 8};
}
constexpr float radians = 0.01745329252f;
inline float bearing(Path path, float distance) {
    // Four map units on each side span roughly 860 m of travelled road.
    Point a = pointAt(path, distance - 4), b = pointAt(path, distance + 4);
    if (std::hypot(b.x - a.x, b.y - a.y) < .1f)
        b = pointAt(path, distance);
    return std::fmod(std::atan2(b.x - a.x, a.y - b.y) / radians + 360.f, 360.f);
}
// Interpolate the small elapsed interval before adding it to the epoch timestamp.
inline int64_t passageTime(int64_t from, int64_t to, float fraction) {
    return from + std::llround(double(to - from) * fraction);
}
struct Match {
    float distance = 0, error = INFINITY;
};
inline Match nearest(Path path, Point fix, float expected) {
    Match best;
    for (unsigned i = 1; i < path.count; ++i) {
        const auto &a = path.points[i - 1], &b = path.points[i];
        float dx = (b.x - a.x) / 8.f, dy = (b.y - a.y) / 8.f;
        float x = fix.x - a.x / 8.f, y = fix.y - a.y / 8.f;
        float t = std::clamp((x * dx + y * dy) / (dx * dx + dy * dy), 0.f, 1.f);
        float along = a.distance + t * (b.distance - a.distance);
        float error = std::hypot(x - t * dx, y - t * dy);
        if (expected >= 0)
            error += .35f * std::abs(along / path.length() - expected);
        if (error < best.error)
            best = {along, error};
    }
    return best;
}
// Each offset selects the single, closed double or open double in the packed atlas.
enum class View { Side = 0, Front = 4, Roof = 7, Oblique = 10 };
inline View vehicleView(float heading, unsigned spriteCount = 13) {
    if (!(heading >= 0 && heading <= 360))
        return View::Front;
    if (spriteCount == 7)
        return View::Side;
    if (spriteCount == 10) {
        // Earlier packages carry two elevations with the original roof sectors.
        return heading >= 315 || heading <= 45 || (heading >= 135 && heading <= 205) ? View::Roof : View::Side;
    }
    float tilt = std::abs(std::fmod(heading, 180.f) - 90);
    if (tilt <= 22.5f) return View::Side;
    if (tilt >= 67.5f) return View::Roof;
    return View::Oblique;
}
inline constexpr unsigned railAtlasFrames = 16;
inline constexpr unsigned operatorAtlasFrames = 24;
inline int railSideAsset(std::string_view agency, unsigned frames) {
    if (frames < operatorAtlasFrames) return 3;
    if (agency == "Avanti West Coast" || agency == "VT" || agency == "AWC") return 16;
    if (agency == "TransPennine Express" || agency == "TP" || agency == "TPE") return 20;
    return 3;
}
struct Sprite {
    int asset;
    View view;
};
inline Sprite vehicleSprite(int sideAsset, float heading, unsigned frames) {
    if (sideAsset >= int(railAtlasFrames) && unsigned(sideAsset) + 3 < frames) {
        const auto view = vehicleView(heading, frames);
        const int offset = view == View::Roof ? 1 : view == View::Oblique ? 2 : view == View::Front ? 3 : 0;
        return {sideAsset + offset, view};
    }
    if (sideAsset != 3) {
        View view = vehicleView(heading, frames);
        return {sideAsset + static_cast<int>(view), view};
    }
    if (frames >= railAtlasFrames) {
        switch (vehicleView(heading, frames)) {
        case View::Roof: return {13, View::Roof};
        case View::Oblique: return {14, View::Oblique};
        case View::Front: return {15, View::Front};
        case View::Side: break;
        }
    }
    return {3, View::Side};
}
inline float vehicleScale(float zoom) {
    const float stops = std::log2(zoom);
    return std::min(2.4f, 1.f + .35f * stops) * std::min(1.f, .8f + .1f * stops);
}
struct Box {
    float x, y, w, h;
};
// A displayed slot and its oriented collision rectangle. Map Y increases south.
struct Slot {
    Point point;
    float bearing, distance, lane;
    int path;
    Point forward, centre;
    float length, width; // Half-extents, including the white outline.
    Box box;
};
constexpr float halfLane = 12.f;
inline Slot slot(Point p, float heading, float distance, int path, float unit, float lane, unsigned frames) {
    const float a = (heading >= 0 ? heading : 90) * radians;
    const Point f{std::sin(a), -std::cos(a)};
    p.x += lane * unit * f.y;
    p.y -= lane * unit * f.x;
    const float nose = path >= 0 ? 2.5f * unit : 0.f;
    const Point centre{p.x + nose * f.x, p.y + nose * f.y};
    const float length = (path >= 0 ? 19.3f : 19.f) * unit;
    const float width = (path >= 0 && vehicleView(heading, frames) == View::Roof ? 8.3f : 11.5f) * unit;
    const float w = length * std::abs(f.x) + width * std::abs(f.y);
    const float h = length * std::abs(f.y) + width * std::abs(f.x);
    return {p, heading, distance, lane, path, f, centre, length, width, {centre.x-w, centre.y-h, 2*w, 2*h}};
}
// Test the two long and two short axes of the rotated icons.
inline float penetration(const Slot &a, const Slot &b) {
    if (a.box.x + a.box.w <= b.box.x || b.box.x + b.box.w <= a.box.x ||
        a.box.y + a.box.h <= b.box.y || b.box.y + b.box.h <= a.box.y) return 0;
    const float dx = a.centre.x - b.centre.x, dy = a.centre.y - b.centre.y;
    const auto f = a.forward, g = b.forward;
    const float c = std::abs(f.x*g.x + f.y*g.y), s = std::abs(f.x*g.y - f.y*g.x);
    return std::max(0.f, std::min({
        a.length + b.length*c + b.width*s - std::abs(dx*f.x + dy*f.y),
        a.width + b.length*s + b.width*c - std::abs(dx*f.y - dy*f.x),
        b.length + a.length*c + a.width*s - std::abs(dx*g.x + dy*g.y),
        b.width + a.length*s + a.width*c - std::abs(dx*g.y - dy*g.x)}));
}
inline float cost(const Slot &candidate, const std::vector<Slot> &occupied, const Slot *omit = nullptr) {
    float score = 0;
    for (const auto &other : occupied)
        if (&other != omit) score += penetration(candidate, other);
    return score;
}
struct Marker {
    unsigned index;
    Point point;
    float bearing;
    int path;
    float distance;
    Box box{};
    float drawDistance{};
};
template <class Inside>
Slot placeBus(const Marker &m, Path path, std::vector<Slot> &occupied, float unit,
              Inside inside, unsigned frames, bool allowLanes) {
    Slot best = slot(pointAt(path, m.distance), bearing(path, m.distance), m.distance, m.path, unit, 0, frames);
    float score = cost(best, occupied);
    if (!score || !inside(best.point)) return best;

    auto tryDistance = [&](float d, float lane) {
        const Point anchor = pointAt(path, d);
        const auto candidate = slot(anchor, bearing(path, d), d, m.path, unit, lane, frames);
        if (!inside(candidate.point)) return false;
        const float error = cost(candidate, occupied);
        if (lane == halfLane && error) {
            // Split an opposing pair together. An unrelated crossing keeps its own position.
            for (auto &other : occupied) {
                const auto f = candidate.forward;
                if (other.path < 0 || other.lane || f.x*other.forward.x + f.y*other.forward.y > -.92f ||
                    std::abs((other.point.x - anchor.x)*f.y - (other.point.y - anchor.y)*f.x) > 4*unit || !penetration(candidate, other)) continue;
                auto shifted = slot(other.point, other.bearing, other.distance, other.path, unit, halfLane, frames);
                if (!inside(shifted.point) || penetration(shifted, candidate) ||
                    cost(candidate, occupied, &other) || cost(shifted, occupied, &other)) continue;
                other = shifted;
                best = candidate;
                return true;
            }
        }
        if (error < score) { best = candidate; score = error; }
        return error == 0;
    };
    const float step = 3 * unit, length = path.length();
    for (float lane : {0.f, halfLane, 2*halfLane}) {
        if (lane && !allowLanes) break;
        if (lane == halfLane) {
            std::vector<float> neighbours;
            for (const auto &other : occupied)
                if (other.path == m.path && !other.lane && std::abs(other.distance - m.distance) <= 2 * other.length)
                    neighbours.push_back(other.distance);
            std::stable_sort(neighbours.begin(), neighbours.end(), [&](float a, float b) {
                return std::abs(a-m.distance) < std::abs(b-m.distance);
            });
            for (float d : neighbours)
                if (tryDistance(d, 2*halfLane)) return best;
        }
        if (tryDistance(m.distance, lane)) return best;
        for (float delta = step; delta-step < std::max(m.distance, length-m.distance); delta += step) {
            if (delta-step < m.distance && tryDistance(std::max(0.f, m.distance-delta), lane)) return best;
            if (delta-step < length-m.distance && tryDistance(std::min(length, m.distance+delta), lane)) return best;
        }
    }
    return best;
}
// Input order is fixed positions first, then directed path and journey progress.
template <class Inside>
float layout(std::vector<Marker> &markers, const std::vector<Path> &paths, float unit, Inside inside, unsigned frames) {
    std::vector<Slot> slots;
    slots.reserve(markers.size());
    float size = 1;
    for (float factor : {1.f, .92f, .85f}) {
        size = factor;
        slots.clear();
        bool crowded = false;
        for (const auto &m : markers) {
            const auto placed = m.path >= 0 ? placeBus(m, paths[m.path], slots, unit*size, inside, frames, size == .85f)
                                            : slot(m.point, m.bearing, m.distance, -1, unit*size, 0, frames);
            if (placed.path >= 0 && inside(placed.point) && cost(placed, slots)) crowded = true;
            slots.push_back(placed);
        }
        if (!crowded) break;
    }
    // A slot found behind a neighbour goes to the earlier bus in the queue.
    for (size_t first = 0; first < markers.size();) {
        size_t end = first + 1;
        while (end < markers.size() && markers[end].path == markers[first].path) ++end;
        if (markers[first].path >= 0)
            std::stable_sort(slots.begin()+first, slots.begin()+end,
                             [](const Slot &a, const Slot &b) { return a.distance < b.distance; });
        for (size_t i = first; i < end; ++i) {
            markers[i].point = slots[i].point;
            markers[i].bearing = slots[i].bearing;
            markers[i].box = slots[i].box;
            markers[i].drawDistance = slots[i].distance;
        }
        first = end;
    }
    return size;
}
} // namespace lakes::bus

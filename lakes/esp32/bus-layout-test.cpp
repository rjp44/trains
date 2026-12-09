#include "main/bus_layout.h"
#include <cassert>

using namespace lakes::bus;

int main() {
    constexpr int64_t gpsTime = 1796817880000;
    assert(passageTime(gpsTime, gpsTime + 40000, .5f) == gpsTime + 20000);
    const Vertex east[] = {{0, 800, 0}, {2160, 800, 270}};
    const Vertex north[] = {{1080, 2000, 0}, {1080, 0, 250}};
    std::vector<Path> paths{{east, 2}, {north, 2}};
    assert(bearing(paths[0], 0) == 90 && bearing(paths[1], 250) == 0);
    for (float axis : {0.f, 180.f})
        for (float sign : {-1.f, 1.f}) {
            auto view = [&](float offset) { return vehicleView(std::fmod(360 + axis + sign * offset, 360.f)); };
            assert(view(0) == View::Roof && view(22.5f) == View::Roof);
            assert(view(22.51f) == View::Oblique && view(45) == View::Oblique && view(67.49f) == View::Oblique);
            assert(view(67.5f) == View::Side && view(90) == View::Side);
        }
    assert(vehicleView(360) == View::Roof && vehicleView(-1) == View::Front && vehicleView(NAN) == View::Front);
    for (int heading = 0; heading <= 360; ++heading) {
        auto train = vehicleSprite(3, heading, railAtlasFrames);
        auto view = vehicleView(heading);
        assert(train.view == view);
        assert(train.asset == (view == View::Roof ? 13 : view == View::Oblique ? 14 : 3));
        for (unsigned old : {7u, 10u, 13u}) {
            auto legacy = vehicleSprite(3, heading, old);
            assert(legacy.asset == 3 && legacy.view == View::Side);
        }
        for (int bus = 0; bus < 3; ++bus)
            assert(vehicleSprite(bus, heading, railAtlasFrames).asset == bus + static_cast<int>(view));
        assert(vehicleView(heading, 7) == View::Side);
        bool oldRoof = heading >= 315 || heading <= 45 || (heading >= 135 && heading <= 205);
        assert(vehicleView(heading, 10) == (oldRoof ? View::Roof : View::Side));
    }
    for (auto name : {"Avanti West Coast","VT","TransPennine Express","TP"}) {
        int side = railSideAsset(name,operatorAtlasFrames);
        assert(side == (std::string_view(name)=="VT" || std::string_view(name)=="Avanti West Coast" ? 16 : 20));
        assert(vehicleSprite(side,90,24).asset == side);
        assert(vehicleSprite(side,0,24).asset == side+1);
        assert(vehicleSprite(side,45,24).asset == side+2);
        assert(vehicleSprite(side,-1,24).asset == side+3);
        assert(railSideAsset(name,16) == 3);
    }
    assert(vehicleSprite(24, 90, 28).asset == 24);
    assert(vehicleSprite(24, 180, 28).asset == 25);
    assert(vehicleSprite(24, 315, 28).asset == 26);
    assert(vehicleSprite(24, -1, 28).asset == 27);
    assert(vehicleSprite(3, -1, railAtlasFrames).asset == 15);
    assert(vehicleSprite(3, NAN, railAtlasFrames).view == View::Front);

    assert(vehicleScale(1) == .8f && vehicleScale(4) == 1.7f);
    {
        const Vertex road[] = {{0, 0, 0}, {64, 0, 8}};
        const std::vector<Path> shortRoad{{road, 2}};
        std::vector<Marker> crowd{{0, {0,0}, 90, -1, 0}, {1, {4,4}, 90, 0, 4}};
        const auto inside = [](Point) { return true; };
        const float size = layout(crowd, shortRoad, vehicleScale(1), inside, 24);
        assert(size == .85f && crowd[1].bearing == 90 && crowd[1].point.y < 0);
        assert(crowd[1].point.y >= -24 * vehicleScale(1) * size - .001f);
        std::vector<Marker> single{{1, {4,4}, 90, 0, 4}};
        assert(layout(single, shortRoad, 1, inside, 24) == 1);
        assert(single[0].point.x == 4 && single[0].point.y == 0);

        const Vertex reverse[] = {{64, 0, 0}, {0, 0, 8}};
        const std::vector<Path> directions{{road, 2}, {reverse, 2}};
        std::vector<Marker> opposing{{0, {4,0}, 90, 0, 4}, {1, {4,0}, 270, 1, 4}};
        layout(opposing, directions, 1, inside, 24);
        assert(opposing[0].point.y < 0 && opposing[1].point.y > 0);
        assert(std::abs(opposing[0].point.y + opposing[1].point.y) < .001f);
        assert(opposing[0].bearing == 90 && opposing[1].bearing == 270);
    }

    const Vertex zigzag[] = {{0, 96, 0}, {0, 8, 11}, {8, 8, 12}, {8, 0, 13}, {0, 0, 14}, {0, -96, 26}};
    const Path path{zigzag, 6};
    auto middle = nearest(path, {1, .5f}, -1);
    assert(middle.distance == 12.5f && bearing(path, middle.distance) == 0);

    std::vector<Marker> markers{{0, {135, 100}, 90, -1, 0},
                                {1, {134, 100}, 90, 0, 134},
                                {2, {135, 100}, 90, 0, 135},
                                {3, {136, 100}, 90, 0, 136},
                                {4, {135, 101}, 0, 1, 149}};
    const float size = layout(markers, paths, 1.f, [](Point) { return true; }, 24);
    assert(size == 1);
    assert(markers[0].point.x == 135 && markers[0].point.y == 100);
    assert(markers[1].point.x < markers[2].point.x && markers[2].point.x < markers[3].point.x);
    for (unsigned i = 0; i < markers.size(); ++i) {
        assert(markers[i].index == i);
        if (markers[i].path == 0)
            assert(markers[i].point.y == 100);
        if (markers[i].path == 1)
            assert(markers[i].point.x == 135);
        const auto &m = markers[i];
        for (unsigned j = 0; j < i; ++j) {
            const auto &v = markers[j];
            assert(!penetration(slot(m.point, m.bearing, m.drawDistance, m.path, size, 0, 24),
                                slot(v.point, v.bearing, v.drawDistance, v.path, size, 0, 24)));
        }
    }
}

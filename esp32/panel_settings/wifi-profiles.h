#pragma once
#include <algorithm>
#include <cstdint>
#include <cstring>
#include <string_view>
#include <vector>

namespace panel::wifi {
struct Credentials {
    uint8_t ssid[32]{}, pass[64]{};
    std::string_view name() const {
        const auto *text = reinterpret_cast<const char *>(ssid);
        return {text, strnlen(text, sizeof(ssid))};
    }
};
static_assert(sizeof(Credentials) == 96); // Original USB and touchscreen NVS record.

using Profiles = std::vector<Credentials>;

inline const Credentials *find(const Profiles &profiles, std::string_view ssid) {
    const auto it = std::find_if(profiles.begin(), profiles.end(),
                                 [&](const auto &c) { return c.name() == ssid; });
    return it == profiles.end() ? nullptr : &*it;
}

// A confirmed password replaces older passwords for its SSID. USB provisioning is
// confirmed on the next boot, so retain the old password as a fallback until then.
inline bool remember(Profiles &profiles, const Credentials &c, bool confirmed) {
    const auto identical = [&](const Credentials &entry) {
        return entry.name() == c.name() && std::memcmp(entry.pass, c.pass, sizeof(c.pass)) == 0;
    };
    const auto superseded = [&](const Credentials &entry) {
        return confirmed ? entry.name() == c.name() : identical(entry);
    };
    if (!profiles.empty() && identical(profiles.front()) &&
        std::none_of(profiles.begin() + 1, profiles.end(), superseded)) return false;
    profiles.erase(std::remove_if(profiles.begin(), profiles.end(), superseded), profiles.end());
    profiles.insert(profiles.begin(), c);
    return true;
}
} // namespace panel::wifi

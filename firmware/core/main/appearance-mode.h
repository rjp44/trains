#pragma once

namespace transport {
enum class AppearanceMode { Light, Dark, Sunset };

constexpr AppearanceMode nextAppearanceMode(AppearanceMode mode) {
    switch (mode) {
    case AppearanceMode::Light: return AppearanceMode::Dark;
    case AppearanceMode::Dark: return AppearanceMode::Sunset;
    case AppearanceMode::Sunset: return AppearanceMode::Light;
    }
    return AppearanceMode::Light;
}
} // namespace transport

#pragma once
#include "appearance-mode.h"
#include <cstdint>

namespace transport {
constexpr int toolbarHeight = 52;
constexpr int sourceButtonWidth = 240;
enum class ToolbarButton { None, Settings, Theme, Source };
ToolbarButton toolbarButton(int x, int y, int width, bool hasSourcePicker = false);
void drawToolbar(uint16_t *pixels, bool portrait, bool dark, AppearanceMode mode);
} // namespace transport

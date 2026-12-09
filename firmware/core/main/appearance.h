#pragma once
#include "appearance-mode.h"
#include "lvgl.h"
namespace transport {
void initAppearance(bool lakes);
void appearanceOptions(lv_obj_t *parent);
AppearanceMode appearanceMode();
void toggleAppearance();
void pollAppearance();
} // namespace transport

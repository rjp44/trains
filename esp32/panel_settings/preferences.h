#pragma once
#include "night-backlight.h"
#include <cstdint>

namespace panel {
enum class Sound : uint8_t { Off, Stops, All };
void loadPreferences();
bool savePreferences();
Sound sound();
unsigned volume();
unsigned brightness();
void setSound(Sound value);
void setVolume(unsigned value);
bool setBrightness(unsigned value);
DailyWindow nightSchedule();
void setNightSchedule(DailyWindow schedule);
QuietWindows quietWindows();
void setQuietWindow(unsigned index, DailyWindow window);
bool quietNow();
void backlightTouch(bool down);
void pollBacklight();
void startBacklight();
// Temporarily gate the LCD backlight during flash programming. Preserves the saved level.
bool gateBacklight(bool off);
void hornInit();
void busAlert();
void trainHorn(bool down, bool bookedStop);
// Takes ownership of a validated, heap-allocated stereo WAV including its header.
void replayHorn(bool down, bool bookedStop, uint8_t *wave, unsigned frames);
void stopReplayHorn();
} // namespace panel
